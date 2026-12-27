import { corsPreflight, oauthJson } from '@/lib/auth/oauth/http';
import {
  authorizationServerMetadata,
  requestOrigin,
} from '@/lib/auth/oauth/metadata';

export function GET(request: Request) {
  return oauthJson(authorizationServerMetadata(requestOrigin(request)));
}

export function OPTIONS() {
  return corsPreflight();
}
