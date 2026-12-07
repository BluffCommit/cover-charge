// Boot. Everything is wired in src/app/.
import 'pixi.js/unsafe-eval'; // shader sync without eval, so the CSP needs no 'unsafe-eval'
import { boot } from './app/game';

void boot();
