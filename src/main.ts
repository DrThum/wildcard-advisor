import './ui/style.css';
import { mountApp } from './ui/app.ts';
import { must } from './ui/dom.ts';

mountApp(must<HTMLElement>(document, '#app'));
