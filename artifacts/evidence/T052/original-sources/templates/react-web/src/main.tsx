import { createRoot } from 'react-dom/client';
import { App } from './generated/App';
import './generated/styles.css';
createRoot(document.getElementById('root')!).render(<App />);
