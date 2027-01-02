import type { TestProject } from 'vitest/node';
import { startLocalDatabase } from './cluster';

declare module 'vitest' {
  export interface ProvidedContext {
    localDbSocketDir: string;
  }
}

export default function setup(project: TestProject) {
  const database = startLocalDatabase();
  project.provide('localDbSocketDir', database.socketDir);
  return () => database.stop();
}
