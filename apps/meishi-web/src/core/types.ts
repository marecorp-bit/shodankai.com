/** 正規化座標（0〜1、原点は画像の左上）の矩形 */
export interface OCRRect { x: number; y: number; width: number; height: number }

/** OCR が返した 1 行分の認識結果 */
export interface OCRLine {
  text: string;
  /** OCR エンジンが返した信頼度 0〜1（独自の検証結果とは別に保持する） */
  confidence: number;
  box: OCRRect;
  /** 縦書きとして認識した行 */
  vertical?: boolean;
}

export type CardSide = 'front' | 'back';
