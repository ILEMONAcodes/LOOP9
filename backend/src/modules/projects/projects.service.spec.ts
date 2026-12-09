import { NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { RequestContextStorage } from '../../common/context/request-context.storage.js';
import { ProjectsService } from './projects.service.js';

const ORG_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PROJECT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

describe('ProjectsService organization scope', () => {
  it('does not return a project that belongs to another organization', async () => {
    const query = vi.fn(async () => ({ rows: [] }));
    const contexts = new RequestContextStorage();
    const service = new ProjectsService({ query } as never, contexts);

    await expect(
      contexts.run(
        { userId: 'user-a', role: 'manager', organizationId: ORG_A },
        () => service.getGeofence(PROJECT_B),
      ),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('organization_id = $2::uuid'),
      [PROJECT_B, ORG_A],
    );
  });
});
