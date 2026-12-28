import '@djwirzz/tokens/felt-night.css';
import './ui/app.ts';

// The whole app is tournament mode (ADR 0011): an accent and a header band on felt-night.
document.documentElement.dataset['mode'] = 'tournament';
