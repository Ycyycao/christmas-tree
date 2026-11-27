const STORAGE_KEY = 'magical_christmas_tree_config_v1';

export const THEMES = {
  gold: {
    name: '香槟流金',
    primary: '#ffd580',
    secondary: '#fff6db',
    accent: '#ff9d3b',
    vortexCore: '#fff2cc',
    vortexOuter: '#d99136',
    starColor: '#fff5d6',
    starHalo: '#ffae42',
    fireworkColors: ['#fff4cc', '#ffd166', '#ff9f43', '#ffeaa7']
  },
  ice: {
    name: '冰雪极光',
    primary: '#7ce8ff',
    secondary: '#f0fbff',
    accent: '#3b82f6',
    vortexCore: '#dff8ff',
    vortexOuter: '#2563eb',
    starColor: '#f0fcff',
    starHalo: '#60a5fa',
    fireworkColors: ['#ffffff', '#7ce8ff', '#60a5fa', '#c4b5fd']
  },
  rose: {
    name: '玫金星梦',
    primary: '#ffb3d9',
    secondary: '#fff0f7',
    accent: '#f59e0b',
    vortexCore: '#ffe4f2',
    vortexOuter: '#db2777',
    starColor: '#fff0f6',
    starHalo: '#f472b6',
    fireworkColors: ['#fff0f6', '#ffb3d9', '#fde68a', '#f472b6']
  },
  emerald: {
    name: '翡翠圣诞',
    primary: '#6ee7b7',
    secondary: '#fef3c7',
    accent: '#f59e0b',
    vortexCore: '#ecfdf5',
    vortexOuter: '#059669',
    starColor: '#fffbeb',
    starHalo: '#fbbf24',
    fireworkColors: ['#fef3c7', '#6ee7b7', '#fbbf24', '#f87171']
  }
};

export const DEFAULT_CONFIG = {
  mainTitle: 'Merry Christmas',
  subTitle: 'MAY YOUR DAYS BE MERRY AND BRIGHT',
  openText: '今天你开心了吗？',
  okText: '圣诞快乐 万事胜意',
  countdownText: '愿你岁岁平安',
  autoCountdownSurprise: true,
  theme: 'gold',
  photoFloatScale: 0.72,
  photoZoomScale: 2.0
};

export function loadConfig() {
  let saved = {};
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      saved = JSON.parse(raw);
    }
  } catch (err) {
    console.warn('Failed to load config from localStorage:', err);
  }

  // URL search params override localStorage for shareable custom links
  const params = new URLSearchParams(window.location.search);
  const fromUrl = {};
  const urlMap = {
    title: 'mainTitle',
    sub: 'subTitle',
    open: 'openText',
    ok: 'okText',
    cd: 'countdownText',
    theme: 'theme'
  };

  for (const [paramKey, configKey] of Object.entries(urlMap)) {
    const val = params.get(paramKey);
    if (val !== null && val.trim() !== '') {
      if (configKey === 'theme' && !THEMES[val]) continue;
      fromUrl[configKey] = val.trim();
    }
  }

  if (params.has('auto')) {
    fromUrl.autoCountdownSurprise = params.get('auto') !== '0';
  }
  if (params.has('pfloat')) {
    const v = parseFloat(params.get('pfloat'));
    if (!Number.isNaN(v)) fromUrl.photoFloatScale = Math.min(1.6, Math.max(0.35, v));
  }
  if (params.has('pzoom')) {
    const v = parseFloat(params.get('pzoom'));
    if (!Number.isNaN(v)) fromUrl.photoZoomScale = Math.min(3.5, Math.max(1.2, v));
  }

  return {
    ...DEFAULT_CONFIG,
    ...saved,
    ...fromUrl
  };
}

export function saveConfig(config) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  } catch (err) {
    console.warn('Failed to save config to localStorage:', err);
  }
}

export function resetConfig() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch (err) {
    console.warn('Failed to clear config:', err);
  }
  return { ...DEFAULT_CONFIG };
}

export function buildShareUrl(config) {
  const url = new URL(window.location.href);
  url.search = '';
  url.searchParams.set('title', config.mainTitle);
  url.searchParams.set('sub', config.subTitle);
  url.searchParams.set('open', config.openText);
  url.searchParams.set('ok', config.okText);
  url.searchParams.set('cd', config.countdownText);
  url.searchParams.set('theme', config.theme);
  url.searchParams.set('auto', config.autoCountdownSurprise ? '1' : '0');
  url.searchParams.set('pfloat', String(config.photoFloatScale));
  url.searchParams.set('pzoom', String(config.photoZoomScale));
  return url.toString();
}
