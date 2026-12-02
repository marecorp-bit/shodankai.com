// 撮影 → 保存 → 補正 → OCR → 抽出 → 品質チェック → 再解析 → 登録 の処理キュー。
// - 撮影直後に元画像を保存し、「処理中」として記録する（画面を閉じても画像を失わない）
// - 重い処理は Web Worker で 1 件ずつ実行し、撮影は止めない
// - 起動時に未処理のものを再投入する

import { useSyncExternalStore } from 'react';
import { db, uid, newPerson, type CardStatus } from '../db/db';
import { applyCard, asCard, duplicatesFor, refreshDerived, relinkCompany, updateWithHistory } from '../db/store';
import { mergeCards, type ParsedCard } from '../core/parser';
import type { CardSide } from '../core/types';
import type { Quad } from '../core/autocapture';
import { processInWorker } from '../ocr/client';
import { getSettings, policyFromSettings } from '../settings';
import { VARIANT_LABELS, type Variant } from './processCard';

interface Job { personId: string; scanId: string; side: CardSide }

export interface PipelineState {
  captured: number; registered: number; needsReview: number; failed: number;
  processing: number; lastMessage: string; queuedPersonIds: string[]; lastMs: number;
}

const VERDICT_LABEL: Record<string, string> = { autoRegister: '自動登録可', needsReview: '要確認', failed: '失敗' };

class Pipeline {
  private queue: Job[] = [];
  private current: Job | null = null;
  private running = false;
  private resumed = false;
  private state: PipelineState = { captured: 0, registered: 0, needsReview: 0, failed: 0, processing: 0, lastMessage: '', queuedPersonIds: [], lastMs: 0 };
  private listeners = new Set<() => void>();

  subscribe = (cb: () => void) => { this.listeners.add(cb); return () => { this.listeners.delete(cb); }; };
  getState = () => this.state;
  private emit(patch: Partial<PipelineState> = {}) {
    const all = [...this.queue, ...(this.current ? [this.current] : [])];
    this.state = { ...this.state, ...patch, processing: all.length, queuedPersonIds: all.map((j) => j.personId) };
    this.listeners.forEach((l) => l());
  }

  resetCounts() { this.emit({ captured: 0, registered: 0, needsReview: 0, failed: 0 }); }

  /** 起動時：未処理の画像を再投入 */
  async resume() {
    if (this.resumed) return;
    this.resumed = true;
    const scans = await db.scans.where('processed').equals(0).sortBy('createdAt');
    for (const s of scans) this.queue.push({ personId: s.personId, scanId: s.id, side: s.side });
    this.emit();
    this.kick();
  }

  /** 撮影画像を保存して処理キューに入れる */
  async enqueue(blob: Blob, side: CardSide = 'front', attachTo?: string, hintQuad: Quad | null = null): Promise<string> {
    const scanId = uid(), imageId = uid();
    let personId = attachTo;
    await db.transaction('rw', [db.images, db.people, db.scans], async () => {
      await db.images.add({ id: imageId, blob });
      if (!personId || !(await db.people.get(personId))) {
        const p = newPerson();
        personId = p.id;
        await db.people.add(p);
      }
      await db.scans.add({ id: scanId, personId: personId!, side, originalImageId: imageId, processedImageId: '', ocrText: '', ocrLines: [],
        parsed: null, attemptSummary: '', ocrConfidence: 0, processed: 0, hintQuad, createdAt: Date.now() });
    });
    this.queue.push({ personId: personId!, scanId, side });
    this.emit({ captured: this.state.captured + 1 });
    this.kick();
    return personId!;
  }

  /** 手動で再解析 */
  async reprocess(personId: string) {
    const scans = (await db.scans.where('personId').equals(personId).toArray()).sort((a, b) => (a.side === b.side ? a.createdAt - b.createdAt : a.side === 'front' ? -1 : 1));
    for (const s of scans) { await db.scans.update(s.id, { processed: 0 }); this.queue.push({ personId, scanId: s.id, side: s.side }); }
    await db.people.update(personId, { status: 'processing' as CardStatus });
    this.emit();
    this.kick();
  }

  private kick() {
    if (this.running || !this.queue.length) return;
    this.running = true;
    void this.loop();
  }

  private async loop() {
    while (this.queue.length) {
      const job = this.queue.shift()!;
      this.current = job;
      this.emit();
      // 一時的なエラー（モデルの読み込み中など）は間を空けて 2 回まで再試行する
      for (let attempt = 1; ; attempt++) {
        try {
          await this.run(job);
          break;
        } catch (e) {
          if (attempt < 3) { await new Promise((r) => setTimeout(r, 1500 * attempt)); continue; }
          // それでも失敗したら、画像は保存済みのまま要確認（読み取り失敗）に回す
          await this.markFailed(job, `処理中にエラーが発生しました: ${(e as Error).message}`);
          break;
        }
      }
      this.current = null;
      this.emit();
    }
    this.running = false;
  }

  private async markFailed(job: Job, message: string) {
    await db.scans.update(job.scanId, { processed: 1 });
    const p = await db.people.get(job.personId);
    if (p && job.side === 'front') {
      await db.people.update(p.id, { status: 'failed', initialVerdict: p.initialVerdict || 'failed', issues: [{ message, severity: 'error' }], updatedAt: Date.now() });
      this.emit({ failed: this.state.failed + 1, lastMessage: '読み取り失敗（画像は保存済み）' });
    }
  }

  private async run(job: Job) {
    const scan = await db.scans.get(job.scanId);
    if (!scan) return;
    const img = await db.images.get(scan.originalImageId);
    if (!img) { await this.markFailed(job, '画像が見つかりません'); return; }
    const settings = getSettings();
    const r = await processInWorker(img.blob, policyFromSettings(settings), settings.retryEnabled, (scan.hintQuad as Quad | null) ?? null);
    const p = await db.people.get(job.personId);
    if (!p) return; // 処理中に削除された
    const processedImageId = uid();
    await db.images.add({ id: processedImageId, blob: r.processedBlob });
    if (scan.processedImageId) await db.images.delete(scan.processedImageId);
    const chosen = r.chosen;
    await db.scans.update(scan.id, {
      processed: 1, processedImageId, ocrLines: chosen.lines, ocrText: chosen.lines.map((l) => l.text).join('\n'), parsed: chosen.card,
      ocrConfidence: chosen.report.ocrConfidence,
      attemptSummary: r.attempts.map((a) => `${VARIANT_LABELS[a.variant as Variant] ?? a.variant}: ${VERDICT_LABEL[a.verdict] ?? a.verdict} (${a.score.toFixed(1)})`).join('\n') + `\n処理時間 ${(r.ms / 1000).toFixed(1)}秒`,
    });
    this.state.lastMs = r.ms;

    if (job.side === 'back') {
      // 表面が未処理なら、表面の処理時に統合する
      if (p.status !== 'processing') {
        await updateWithHistory(p, mergeCards(asCard(p), chosen.card), '裏面OCR');
        if (p.ocrSnapshot) p.ocrSnapshot = mergeCards(p.ocrSnapshot, chosen.card);
        await relinkCompany(p);
        await refreshDerived(p);
        await db.people.put(p);
      }
      this.emit({ lastMessage: `裏面を追加: ${p.name || '（氏名未確定）'}` });
      return;
    }

    let card: ParsedCard = chosen.card;
    const back = (await db.scans.where('personId').equals(p.id).toArray()).find((s) => s.side === 'back' && s.processed && s.parsed);
    if (back?.parsed) card = mergeCards(card, back.parsed);
    applyCard(p, card);
    p.ocrSnapshot = card;
    p.initialVerdict = chosen.report.verdict;
    const issues = [...chosen.report.issues];
    await relinkCompany(p);
    await refreshDerived(p);

    let status: CardStatus = chosen.report.verdict === 'autoRegister' ? (settings.autoRegister ? 'registered' : 'needsReview')
      : chosen.report.verdict === 'needsReview' ? 'needsReview' : 'failed';
    if (status !== 'failed') {
      const dups = await duplicatesFor(p);
      if (dups.length) {
        p.duplicateCandidateIds = dups.map((d) => d.id);
        issues.push({ message: dups[0].possibleJobChange ? '同姓同名の登録があります（転職・異動の可能性）' : '同一人物の可能性がある登録があります', severity: 'error' });
        status = 'needsReview';
      }
    }
    p.issues = issues;
    p.status = status;
    p.updatedAt = Date.now();
    await db.people.put(p);
    const label = p.name || '（氏名未確定）';
    if (status === 'registered') this.emit({ registered: this.state.registered + 1, lastMessage: `登録: ${label}` });
    else if (status === 'needsReview') this.emit({ needsReview: this.state.needsReview + 1, lastMessage: `要確認: ${label}` });
    else this.emit({ failed: this.state.failed + 1, lastMessage: '読み取り失敗（画像は保存済み）' });
  }
}

export const pipeline = new Pipeline();

export function usePipeline(): PipelineState {
  return useSyncExternalStore(pipeline.subscribe, pipeline.getState);
}
