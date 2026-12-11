import { corsPreflight, oauthJson } from '@/lib/auth/oauth/http';
import {
  protectedResourceMetadata,
  requestOrigin,
} from '@/lib/auth/oauth/metadata';

export function GET(request: Request) {
  return oauthJson(protectedResourceMetadata(requestOrigin(request)));
}

export function OPTIONS() {
  return corsPreflight();
}
