import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, '..', 'data');
const FILE = path.join(DATA_DIR, 'ai-config.json');

const DEFAULTS = {
  provider: 'gemini',       // gemini | openai | groq | custom
  apiKey: '',
  model: 'gemini-3.5-flash-lite',
  baseUrl: ''
};

export function getAiSettings() {
  try {
    const saved = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return { ...DEFAULTS, ...saved };
  } catch { return { ...DEFAULTS }; }
}

export function saveAiSettings(patch) {
  const cur = getAiSettings();
  const next = { ...cur, ...patch };
  if (patch.provider && !patch.model) {
    if (patch.provider === 'gemini') next.model = 'gemini-3.5-flash-lite';
    else if (patch.provider === 'groq') next.model = 'llama-3.1-8b-instant';
    else if (patch.provider === 'openai') next.model = 'gpt-4o-mini';
  }
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(next, null, 2), 'utf8');
  return next;
}

export function effectiveConfig() {
  const s = getAiSettings();
  if (s.apiKey && s.apiKey.trim()) {
    const base = (s.baseUrl || '').trim().replace(/\/+$/, '');
    if (s.provider === 'gemini') {
      return {
        provider: 'gemini',
        apiKey: s.apiKey.trim(),
        model: s.model || 'gemini-3.5-flash-lite',
        baseUrl: base || 'https://generativelanguage.googleapis.com/v1beta'
      };
    }
    if (s.provider === 'groq') {
      return {
        provider: 'openai',
        apiKey: s.apiKey.trim(),
        model: s.model || 'llama-3.1-8b-instant',
        baseUrl: base || 'https://api.groq.com/openai/v1'
      };
    }
    return {
      provider: 'openai',
      apiKey: s.apiKey.trim(),
      model: s.model || 'gpt-4o-mini',
      baseUrl: base || 'https://api.openai.com/v1'
    };
  }
  // fallback to .env
  const envKey = process.env.AI_API_KEY || process.env.OPENAI_API_KEY || '';
  if (envKey) {
    const envBase = (process.env.AI_BASE_URL || process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
    return {
      provider: envBase.includes('generativelanguage') ? 'gemini' : 'openai',
      apiKey: envKey,
      model: process.env.AI_MODEL || process.env.OPENAI_MODEL || 'gpt-4o-mini',
      baseUrl: envBase
    };
  }
  return { provider: s.provider, apiKey: '', model: s.model, baseUrl: s.baseUrl };
}
