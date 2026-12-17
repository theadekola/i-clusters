export const notificationChannels = [
  'discord',
  'telegram',
  'email',
  'slack',
  'teams',
  'pushover',
  'gotify',
  'webhook',
  'ifttt',
];
export const notificationNames: Record<string, string> = {
  discord: 'Discord',
  telegram: 'Telegram',
  email: 'Email (SMTP)',
  slack: 'Slack',
  teams: 'Microsoft Teams',
  pushover: 'Pushover',
  gotify: 'Gotify',
  webhook: 'Custom Webhook',
  ifttt: 'IFTTT',
};
export const channelGuides: Record<string, string> = {
  discord: 'Create an incoming webhook in your Discord channel settings and paste its URL.',
  telegram:
    'Create a bot with BotFather, start it or add it to your chat, and enter the bot token and destination chat ID.',
  email: 'Enter your SMTP relay, sender and recipient. Use an app password if your provider requires it.',
  slack: 'Create a Slack app incoming webhook for your destination channel and paste its full HTTPS URL.',
  teams:
    'Create a Teams Workflows incoming webhook that posts an Adaptive Card. Paste its generated URL. This adapter uses the webhook URL, without interactive Microsoft sign-in.',
  pushover:
    'Create a Pushover application and enter its application token and your user or group key. Device name is optional.',
  gotify:
    'Create an application in your Gotify server and copy its application token. Use a trusted HTTPS base URL; add its CA certificate if needed.',
  webhook:
    'Enter an HTTPS receiver for i-Clusters JSON notifications. An optional bearer token authenticates the request. Tests make a real POST to the receiver.',
  ifttt:
    'Create a Webhooks “Receive a web request” applet and enter its event name and Webhooks key. i-Clusters supplies title, source and details as value1, value2 and value3. Testing can trigger the applet’s actions.',
};
export const channelDefaults = () =>
  Object.fromEntries(notificationChannels.map(id => [id, ['discord', 'telegram', 'email'].includes(id)]));
