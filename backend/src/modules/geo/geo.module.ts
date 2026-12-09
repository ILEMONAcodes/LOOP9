import { Module, NotFoundException } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { ProjectsService } from '../projects/projects.service.js';
import {
  PROJECTS_GEOFENCE_READER,
  type ProjectsGeofenceReader,
} from './geo.contracts.js';
import { GeoController } from './geo.controller.js';
import { GeoPurgeService } from './geo.purge.service.js';
import { GeofenceService } from './geofence.service.js';
import { VerificationService } from './verification.service.js';

@Module({
  imports: [AuthModule, ProjectsModule],
  controllers: [GeoController],
  providers: [
    {
      provide: PROJECTS_GEOFENCE_READER,
      useFactory: (projects: ProjectsService): ProjectsGeofenceReader => ({
        async getGeofence(projectId) {
          try {
            const project = await projects.getGeofence(projectId);

            return {
              projectId: project.projectId,
              latitude: project.coordinates.latitude,
              longitude: project.coordinates.longitude,
              radiusM: project.radiusM,
            };
          } catch (error) {
            if (
              error instanceof NotFoundException &&
              (error.getResponse() as { code?: string }).code ===
                'PROJECT_NOT_FOUND'
            ) {
              return undefined;
            }

            throw error;
          }
        },
      }),
      inject: [ProjectsService],
    },
    GeofenceService,
    VerificationService,
    GeoPurgeService,
  ],
  exports: [GeofenceService, VerificationService, GeoPurgeService],
})
export class GeoModule {}
