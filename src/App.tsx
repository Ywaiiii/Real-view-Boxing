import { useEffect, type ReactNode } from 'react';
import { cameraSession } from './app/cameraSession';
import { ActionTestPage } from './pages/ActionTestPage';
import { CameraSetupPage } from './pages/CameraSetupPage';
import { FightPage } from './pages/FightPage';
import { HomePage } from './pages/HomePage';
import { ModeSelectPage } from './pages/ModeSelectPage';
import { SettingsPage } from './pages/SettingsPage';
import { SyncPage } from './pages/SyncPage';
import { useAppStore } from './store/appStore';
import styles from './App.module.css';

export function App() {
  const screen = useAppStore((state) => state.screen);
  const reduceMotion = useAppStore((state) => state.settings.reduceMotion);

  useEffect(() => {
    document.documentElement.dataset.reduceMotion = reduceMotion ? 'true' : 'false';
  }, [reduceMotion]);

  // 离开摄像头页、动作测试页、同步实验室与对战页时释放摄像头；页面之间保留视频流用于预览与画中画
  useEffect(() => {
    if (screen === 'home' || screen === 'modes' || screen === 'settings') {
      cameraSession.stop();
    }
  }, [screen]);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [screen]);

  // 对战场面是固定全屏的 Phaser 画布，不能包在带 transform 的过渡容器里，淡入由 FightPage 自己处理
  if (screen === 'fight') return <FightPage />;

  let page: ReactNode;
  switch (screen) {
    case 'home':
      page = <HomePage />;
      break;
    case 'modes':
      page = <ModeSelectPage />;
      break;
    case 'cameraSetup':
      page = <CameraSetupPage />;
      break;
    case 'vision':
      page = <ActionTestPage />;
      break;
    case 'sync':
      page = <SyncPage />;
      break;
    case 'settings':
      page = <SettingsPage />;
      break;
  }

  return (
    <div key={screen} className={styles.screen}>
      {page}
    </div>
  );
}
