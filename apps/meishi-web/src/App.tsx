import { useEffect } from 'react';
import { useRoute, navigate } from './ui/router';
import { seedIfNeeded } from './db/store';
import { pipeline, usePipeline } from './scan/pipeline';
import HomePage from './ui/HomePage';
import ListPage from './ui/ListPage';
import ScanPage from './ui/ScanPage';
import { CompaniesPage, CompanyPage, MergePage } from './ui/CompanyPages';
import { SettingsPage, IndustriesPage } from './ui/SettingsPage';
import PersonPage from './ui/PersonPage';
import EditPage from './ui/EditPage';
import ReviewPage from './ui/ReviewPage';
import { BackupPage, RestorePage } from './ui/BackupPages';
import AccuracyPage from './ui/AccuracyPage';
import { Icon } from './ui/components';

const TABS = [
  { path: 'home', label: 'ホーム', icon: 'home' },
  { path: 'list', label: '名刺一覧', icon: 'list' },
  { path: 'scan', label: 'スキャン', icon: 'camera' },
  { path: 'companies', label: '会社一覧', icon: 'building' },
  { path: 'settings', label: '設定', icon: 'gear' },
] as const;

export default function App() {
  const route = useRoute();
  const state = usePipeline();
  useEffect(() => {
    void seedIfNeeded().then(() => pipeline.resume());
    // ブラウザによる自動削除を防ぐため、永続保存を要求する
    void navigator.storage?.persist?.();
  }, []);

  const [head, id, sub] = route;
  const tab = head === 'person' || head === 'review' ? 'list' : head === 'company' || head === 'merge' ? 'companies'
    : ['backup', 'restore', 'accuracy', 'industries'].includes(head ?? '') ? 'settings' : head ?? 'home';

  let page;
  switch (head) {
    case undefined: case 'home': page = <HomePage />; break;
    case 'list': page = <ListPage />; break;
    case 'scan': page = <ScanPage />; break;
    case 'companies': page = <CompaniesPage />; break;
    case 'company': page = <CompanyPage id={id} />; break;
    case 'merge': page = <MergePage />; break;
    case 'settings': page = <SettingsPage />; break;
    case 'industries': page = <IndustriesPage />; break;
    case 'person': page = sub === 'edit' ? <EditPage id={id} mode="edit" /> : sub === 'review' ? <EditPage id={id} mode="review" /> : <PersonPage id={id} />; break;
    case 'review': page = <ReviewPage />; break;
    case 'backup': page = <BackupPage />; break;
    case 'restore': page = <RestorePage />; break;
    case 'accuracy': page = <AccuracyPage />; break;
    default: page = <HomePage />;
  }

  return (
    <div className={`app ${tab === 'scan' ? 'app-scan' : ''}`}>
      <main className="page">{page}</main>
      <nav className="tabbar">
        {TABS.map((t) => (
          <button key={t.path} className={`tab ${tab === t.path ? 'active' : ''}`} onClick={() => navigate('/' + t.path)} aria-label={t.label}>
            <Icon name={t.icon} />
            <span>{t.label}</span>
            {t.path === 'scan' && state.processing > 0 && <span className="badge">{state.processing}</span>}
          </button>
        ))}
      </nav>
    </div>
  );
}
