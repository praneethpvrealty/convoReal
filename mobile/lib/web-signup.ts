import { openCopilotDesktopWeb } from './copilot-links';
import { ENV } from './env';

export function webSignupUrl(): string {
  return `${ENV.apiBaseUrl}/signup`;
}

export function openWebSignup(): Promise<void> {
  return openCopilotDesktopWeb(webSignupUrl());
}
