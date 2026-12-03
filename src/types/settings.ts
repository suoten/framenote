export interface AppSettings {
  apiBaseUrl: string;
  apiKey: string;
  model: string;
  summaryLanguage: 'en' | 'zh';
  autoPauseOnCapture: boolean;
  licenseKey: string;
  isPro: boolean;
  notionToken: string;
  notionParentPageId: string;
  imageUploadUrl: string;
}

export const DEFAULT_SETTINGS: AppSettings = {
  apiBaseUrl: 'https://api.openai.com/v1',
  apiKey: '',
  model: 'gpt-4o-mini',
  summaryLanguage: 'en',
  autoPauseOnCapture: false,
  licenseKey: '',
  isPro: false,
  notionToken: '',
  notionParentPageId: '',
  imageUploadUrl: '',
};
