import type { SandboxProvider, SandboxWorkspace } from '@future-agi/omega-sdk';
import { promises as fs } from 'node:fs';
import { resolve, join, dirname } from 'node:path';
import { randomUUID } from 'node:crypto';

const parentDir = resolve(process.cwd(), 'state', 'omega-workspaces');
const registry = new Map<string, string>();

const windowsWorkspace: SandboxProvider = {
  kind: 'windows',

  async createWorkspace(): Promise<SandboxWorkspace> {
    // Ensure parent exists and is not a symlink
    await fs.mkdir(parentDir, { recursive: true });
    const parentStat = await fs.lstat(parentDir);
    if (parentStat.isSymbolicLink()) {
      throw new Error(`Parent directory ${parentDir} is a symlink`);
    }

    const id = randomUUID();
    const prefix = join(parentDir, `workspace-${id}-`);
    const rootDir = await fs.mkdtemp(prefix);

    registry.set(id, rootDir);

    return {
      id,
      rootDir,
      providerId: windowsWorkspace.kind,
      createdAt: new Date().toISOString(),
    };
  },

  async destroyWorkspace(workspace: SandboxWorkspace): Promise<void> {
    const storedRoot = registry.get(workspace.id);
    if (!storedRoot) {
      throw new Error(`Workspace id ${workspace.id} not found`);
    }
    if (storedRoot !== workspace.rootDir) {
      throw new Error(`Workspace root mismatch for id ${workspace.id}`);
    }
    if (workspace.providerId !== windowsWorkspace.kind) {
      throw new Error(`Provider mismatch for workspace id ${workspace.id}`);
    }
    if (dirname(workspace.rootDir) !== parentDir) {
      throw new Error(`Workspace root is not under the expected parent directory`);
    }

    const entries = await fs.readdir(workspace.rootDir);
    if (entries.length > 0) {
      throw new Error(`Workspace directory ${workspace.rootDir} is not empty`);
    }

    await fs.rmdir(workspace.rootDir);
    registry.delete(workspace.id);
  },

  async exec(): Promise<never> {
    throw new Error('exec is not supported in windowsWorkspace provider');
  },

  async collectArtifacts(): Promise<never> {
    throw new Error('collectArtifacts is not supported in windowsWorkspace provider');
  },
};

export { windowsWorkspace };
