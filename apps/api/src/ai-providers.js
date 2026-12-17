export const aiProviders = {
  n8n: { label: 'n8n (local AI)', types: ['webhook'], defaultModel: 'workflow', models: ['workflow'] },
  openai: {
    label: 'OpenAI',
    base: 'https://api.openai.com/v1/',
    types: ['responses', 'chat-completions'],
    defaultModel: 'gpt-5-mini',
    models: ['gpt-5-mini', 'gpt-5.4-mini', 'gpt-5.4'],
  },
  anthropic: {
    label: 'Anthropic Claude',
    base: 'https://api.anthropic.com/v1/',
    types: ['messages'],
    defaultModel: 'claude-sonnet-5-5',
    models: ['claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-opus-5-5'],
  },
  gemini: {
    label: 'Google Gemini',
    base: 'https://generativelanguage.googleapis.com/v1beta/',
    types: ['generate-content'],
    defaultModel: 'gemini-3.8-flash',
    models: ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite'],
  },
  deepseek: {
    label: 'DeepSeek',
    base: 'https://api.deepseek.com/',
    types: ['chat-completions'],
    defaultModel: 'deepseek-flash',
    models: ['deepseek-flash', 'deepseek-v4-pro'],
  },
  groq: {
    label: 'Groq',
    base: 'https://api.groq.com/openai/v1/',
    types: ['chat-completions'],
    defaultModel: 'openai/gpt-oss-120b',
    models: ['openai/gpt-oss-120b', 'openai/gpt-oss-20b'],
  },
  mistral: {
    label: 'Mistral AI',
    base: 'https://api.mistral.ai/v1/',
    types: ['chat-completions'],
    defaultModel: 'mistral-small-latest',
    models: ['mistral-small-latest', 'mistral-large-latest'],
  },
};
export const publicAIProviders = () =>
  Object.fromEntries(Object.entries(aiProviders).map(([id, { base, ...publicInfo }]) => [id, publicInfo]));
export const validAIModel = value =>
  typeof value === 'string' &&
  /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,149}$/.test(value) &&
  !value.includes('..') &&
  !value.includes('//');

export function n8nWebhook(value) {
  let url;
  try {
    url = new URL(value);
  } catch {}
  if (
    !url ||
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !url.pathname.startsWith('/webhook/') ||
    url.pathname === '/webhook/'
  )
    throw Object.assign(Error('Enter the HTTPS production webhook URL from n8n.'), { status: 400 });
  return url.href;
}
