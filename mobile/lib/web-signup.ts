import { openCopilotDesktopWeb } from './copilot-links';
import { ENV } from './env';

export function webSignupUrl(): string {
  return `${ENV.apiBaseUrl}/signup?utm_source=mobile_app&utm_medium=login`;
}

export function openWebSignup(): Promise<void> {
  return openCopilotDesktopWeb(webSignupUrl());
}
