// SPDX-FileCopyrightText: 2025 Contributors to the CitrineOS Project
//
// SPDX-License-Identifier: Apache-2.0

import { Container } from 'typedi';
import { InterfaceRole } from '../../model/InterfaceRole';
import { ModuleId } from '../../model/ModuleId';
import { OcpiEmptyResponseSchema } from '../../model/OcpiEmptyResponse';
import { OcpiConfigToken } from '../../config/ocpi.types';
import type { Logger } from 'tslog';

jest.mock('@zetra/citrineos-base', () => ({
  HttpMethod: {
    Get: 'GET',
    Post: 'POST',
    Put: 'PUT',
    Patch: 'PATCH',
    Delete: 'DELETE',
  },
  HttpHeader: {
    Authorization: 'Authorization',
  },
}));

// The worker only needs CdrsService as an injected dependency; don't load its import graph.
jest.mock('../CdrsService', () => ({ CdrsService: class {} }));

// The real schema defaults a missing status_code to 1000; mocks bypass Zod, so set it.
const OCPI_SUCCESS = { status_code: 1000 };

jest.mock('../../util/helpers', () => ({
  shouldBroadcastToPartner: jest.fn().mockReturnValue(true),
  handleHttpMethodForPartner: jest.fn((httpMethod: unknown) => httpMethod),
  isGirevePartner: jest.fn(({ countryCode, partyId }) => {
    return countryCode === 'FR' && partyId === '007';
  }),
}));

describe('Gireve broadcast retry mechanism', () => {
  beforeEach(() => {
    Container.set(OcpiConfigToken, {
      gireve: {
        countryCode: 'FR',
        partyId: '007',
        retryIntervalSeconds: 300,
        retryBatchSize: 50,
        retryStaleLockSeconds: 900,
      },
    } as any);
  });

  describe('upsertOnFailure (BaseClientApi broadcastToClients)', () => {
    it('queues a retry when a Sessions push to Gireve fails', async () => {
      const { BaseClientApi } = require('../../trigger/BaseClientApi');
      const { HttpMethod } = require('@zetra/citrineos-base');

      const mockLogger = {
        info: jest.fn(),
        debug: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
      } as unknown as Logger<unknown>;

      const girevePartner = {
        id: 7,
        countryCode: 'FR',
        partyId: '007',
        awsSecretCertificateArn: null,
        partnerProfileOCPI: {
          roles: [{ role: 'EMSP' }],
          endpoints: [
            { identifier: 'sessions_RECEIVER', url: 'https://example.com' },
          ],
          credentials: { token: 'dummy' },
        },
      };

      const mockOcpiGraphqlClient = {
        request: jest.fn().mockResolvedValue({
          TenantPartners: [girevePartner],
        }),
      };

      const mockOutbox = {
        upsertOnFailure: jest.fn().mockResolvedValue(undefined),
      };

      class FailingClientApi extends BaseClientApi {
        // eslint-disable-next-line class-methods-use-this
        getUrl(): string {
          return 'https://example.com';
        }

        async request(): Promise<any> {
          throw new Error('non-2xx');
        }
      }

      const api = new FailingClientApi() as any;
      api.logger = mockLogger;
      api.ocpiGraphqlClient = mockOcpiGraphqlClient;
      api.partnerMtlsCertificateService = {} as any;
      api.gireveBroadcastRetryOutbox = mockOutbox;

      await api.broadcastToClients({
        cpoCountryCode: 'FR',
        cpoPartyId: 'ZET',
        moduleId: ModuleId.Sessions,
        interfaceRole: InterfaceRole.RECEIVER,
        httpMethod: HttpMethod.Patch,
        schema: OcpiEmptyResponseSchema,
        body: { id: 'sess-001' },
        path: '/FR/ZET/sess-001',
      } as any);

      expect(mockOutbox.upsertOnFailure).toHaveBeenCalledWith(
        expect.objectContaining({
          partnerTenantPartnerId: 7,
          moduleId: ModuleId.Sessions,
          resourceType: 'session',
          resourceId: 'sess-001',
          ocpiPath: '/FR/ZET/sess-001',
        }),
      );
    });
  });

  // The PUT takes its resourceId from the body (raw id), the DELETE from the path (encoded
  // id): both must give the same one, or the outbox keeps two rows and replaying the PUT
  // could recreate the tariff deleted at Gireve.
  describe('resourceId of a tariff PUT and DELETE', () => {
    const failedPush = async (httpMethod: string, body?: unknown) => {
      const { BaseClientApi } = require('../../trigger/BaseClientApi');
      const girevePartner = {
        id: 7,
        countryCode: 'FR',
        partyId: '007',
        awsSecretCertificateArn: null,
        partnerProfileOCPI: {
          roles: [{ role: 'EMSP' }],
          endpoints: [
            { identifier: 'tariffs_RECEIVER', url: 'https://example.com' },
          ],
          credentials: { token: 'dummy' },
        },
      };
      const upsertOnFailure = jest.fn().mockResolvedValue(undefined);

      class FailingClientApi extends BaseClientApi {
        // eslint-disable-next-line class-methods-use-this
        getUrl(): string {
          return 'https://example.com';
        }

        async request(): Promise<any> {
          throw new Error('non-2xx');
        }
      }

      const api = new FailingClientApi() as any;
      api.logger = {
        info: jest.fn(),
        debug: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
      };
      api.ocpiGraphqlClient = {
        request: jest
          .fn()
          .mockResolvedValue({ TenantPartners: [girevePartner] }),
      };
      api.partnerMtlsCertificateService = {} as any;
      api.gireveBroadcastRetryOutbox = { upsertOnFailure };

      await api.broadcastToClients({
        cpoCountryCode: 'FR',
        cpoPartyId: 'ZET',
        moduleId: ModuleId.Tariffs,
        interfaceRole: InterfaceRole.RECEIVER,
        httpMethod,
        schema: OcpiEmptyResponseSchema,
        body,
        // As TariffsBroadcaster builds it: the id is encoded in the path
        path: `/FR/ZET/${encodeURIComponent('FR*ZET*T/1')}`,
      } as any);

      return upsertOnFailure.mock.calls[0]?.[0]?.resourceId;
    };

    it('is the raw id for both, even when the id needs encoding', async () => {
      const { HttpMethod } = require('@zetra/citrineos-base');

      expect(await failedPush(HttpMethod.Put, { id: 'FR*ZET*T/1' })).toBe(
        'FR*ZET*T/1',
      );
      expect(await failedPush(HttpMethod.Delete)).toBe('FR*ZET*T/1');
    });
  });

  describe('resourceIdFromPath', () => {
    it('decodes the last segment, and keeps one that is not valid encoding', () => {
      const { resourceIdFromPath } = require('../../trigger/BaseClientApi');

      expect(resourceIdFromPath('/FR/ZET/FR*ZET*T000012')).toBe(
        'FR*ZET*T000012',
      );
      expect(resourceIdFromPath('/FR/ZET/FR*ZET*T%2F1')).toBe('FR*ZET*T/1');
      expect(resourceIdFromPath('/FR/ZET/100%')).toBe('100%');
      expect(resourceIdFromPath('/')).toBeUndefined();
    });
  });

  describe('retry runner runOnce', () => {
    it('marks the retry item as sent when the push succeeds', async () => {
      const {
        GireveBroadcastRetryWorker,
      } = require('../GireveBroadcastRetryWorker');
      const { HttpMethod } = require('@zetra/citrineos-base');

      const mockLogger = {
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
      } as unknown as Logger<unknown>;

      const item = {
        id: 'uuid-1',
        partnerTenantPartnerId: 7,
        cpoCountryCode: 'FR',
        cpoPartyId: 'ZET',
        moduleId: ModuleId.Sessions,
        interfaceRole: InterfaceRole.RECEIVER,
        httpMethod: HttpMethod.Patch,
        resourceType: 'session',
        resourceId: 'sess-001',
        ocpiPath: '/FR/ZET/sess-001',
        payload: { id: 'sess-001' },
        attemptCount: 1,
        nextRetryAt: new Date().toISOString(),
      };

      const mockOutbox = {
        releaseStaleLocks: jest.fn().mockResolvedValue(0),
        claimDueRetries: jest.fn().mockResolvedValue([item]),
        markSent: jest.fn().mockResolvedValue(undefined),
        reschedule: jest.fn().mockResolvedValue(undefined),
      };

      const mockSessionsClientApi = {
        request: jest.fn().mockResolvedValue(OCPI_SUCCESS),
      };

      const mockCdrsClientApi = {
        request: jest.fn(),
      };

      const mockTariffsClientApi = {
        request: jest.fn(),
      };

      const mockOcpiGraphqlClient = {
        request: jest.fn().mockResolvedValue({
          TenantPartners_by_pk: {
            id: 7,
            countryCode: 'FR',
            partyId: '007',
            awsSecretCertificateArn: null,
            partnerProfileOCPI: { credentials: { token: 'dummy' } },
          },
        }),
      };

      const worker = new GireveBroadcastRetryWorker(
        mockOutbox as any,
        mockLogger as any,
        mockSessionsClientApi as any,
        mockCdrsClientApi as any,
        mockTariffsClientApi as any,
        mockOcpiGraphqlClient as any,
      );

      const result = await worker.runOnce();

      expect(mockOutbox.releaseStaleLocks).toHaveBeenCalled();
      expect(mockOutbox.claimDueRetries).toHaveBeenCalled();
      expect(mockSessionsClientApi.request).toHaveBeenCalled();
      expect(mockOutbox.markSent).toHaveBeenCalledWith('uuid-1');
      expect(mockOutbox.reschedule).not.toHaveBeenCalled();
      expect(result).toEqual({
        processed: 1,
        succeeded: 1,
        failed: 0,
        staleLocksReleased: 0,
      });
    });

    describe('CDR retry', () => {
      const buildCdrWorker = (cdrsService: {
        findSentCdrId: jest.Mock;
        markCdrAsSent: jest.Mock;
      }) => {
        const {
          GireveBroadcastRetryWorker,
        } = require('../GireveBroadcastRetryWorker');
        const { HttpMethod } = require('@zetra/citrineos-base');

        const item = {
          id: 'uuid-cdr',
          partnerTenantPartnerId: 7,
          cpoCountryCode: 'FR',
          cpoPartyId: 'ZET',
          moduleId: ModuleId.Cdrs,
          interfaceRole: InterfaceRole.RECEIVER,
          httpMethod: HttpMethod.Post,
          resourceType: 'cdr',
          resourceId: 'FR*ZET*F2028*8552',
          ocpiPath: null,
          payload: { id: 'FR*ZET*F2028*8552' },
          attemptCount: 1,
          nextRetryAt: new Date().toISOString(),
        };

        const mockOutbox = {
          releaseStaleLocks: jest.fn().mockResolvedValue(0),
          claimDueRetries: jest.fn().mockResolvedValue([item]),
          markSent: jest.fn().mockResolvedValue(undefined),
          reschedule: jest.fn().mockResolvedValue(undefined),
        };

        const mockCdrsClientApi = {
          request: jest.fn().mockResolvedValue(OCPI_SUCCESS),
        };

        const mockOcpiGraphqlClient = {
          request: jest.fn().mockResolvedValue({
            TenantPartners_by_pk: {
              id: 7,
              countryCode: 'FR',
              partyId: '007',
              awsSecretCertificateArn: null,
              partnerProfileOCPI: { credentials: { token: 'dummy' } },
            },
          }),
        };

        const worker = new GireveBroadcastRetryWorker(
          mockOutbox as any,
          { info: jest.fn(), warn: jest.fn(), error: jest.fn() } as any,
          { request: jest.fn() } as any,
          mockCdrsClientApi as any,
          { request: jest.fn() } as any,
          mockOcpiGraphqlClient as any,
          cdrsService as any,
        );

        return { worker, mockOutbox, mockCdrsClientApi };
      };

      it('sets successfullySentAt on the CDR row when the retry succeeds', async () => {
        const cdrsService = {
          findSentCdrId: jest.fn().mockResolvedValue(42),
          markCdrAsSent: jest.fn().mockResolvedValue(undefined),
        };
        const { worker, mockOutbox, mockCdrsClientApi } =
          buildCdrWorker(cdrsService);

        const result = await worker.runOnce();

        expect(mockCdrsClientApi.request).toHaveBeenCalled();
        expect(cdrsService.findSentCdrId).toHaveBeenCalledWith(
          'FR*ZET*F2028*8552',
          7,
        );
        expect(cdrsService.markCdrAsSent).toHaveBeenCalledWith(
          42,
          expect.any(String),
        );
        expect(mockOutbox.markSent).toHaveBeenCalledWith('uuid-cdr');
        expect(result.succeeded).toBe(1);
      });

      it('does not reschedule (and re-POST) when marking the CDR row fails', async () => {
        const cdrsService = {
          findSentCdrId: jest.fn().mockRejectedValue(new Error('hasura down')),
          markCdrAsSent: jest.fn(),
        };
        const { worker, mockOutbox } = buildCdrWorker(cdrsService);

        const result = await worker.runOnce();

        expect(cdrsService.markCdrAsSent).not.toHaveBeenCalled();
        expect(mockOutbox.markSent).toHaveBeenCalledWith('uuid-cdr');
        expect(mockOutbox.reschedule).not.toHaveBeenCalled();
        expect(result.succeeded).toBe(1);
      });

      // HTTP 200 + OCPI 2001: Gireve answered (so no retry), but rejected the CDR.
      it('stops retrying but does not mark the CDR sent when the partner rejects it at OCPI level', async () => {
        const cdrsService = {
          findSentCdrId: jest.fn(),
          markCdrAsSent: jest.fn(),
        };
        const { worker, mockOutbox, mockCdrsClientApi } =
          buildCdrWorker(cdrsService);
        mockCdrsClientApi.request.mockResolvedValue({
          status_code: 2001,
          status_message: 'cdr_location.evse_id missing',
        });

        await worker.runOnce();

        expect(cdrsService.markCdrAsSent).not.toHaveBeenCalled();
        expect(mockOutbox.markSent).toHaveBeenCalledWith('uuid-cdr');
        expect(mockOutbox.reschedule).not.toHaveBeenCalled();
      });

      it('does not call markCdrAsSent when the CDR push fails', async () => {
        const cdrsService = {
          findSentCdrId: jest.fn(),
          markCdrAsSent: jest.fn(),
        };
        const { worker, mockOutbox, mockCdrsClientApi } =
          buildCdrWorker(cdrsService);
        mockCdrsClientApi.request.mockRejectedValue(new Error('non-2xx'));

        const result = await worker.runOnce();

        expect(cdrsService.findSentCdrId).not.toHaveBeenCalled();
        expect(cdrsService.markCdrAsSent).not.toHaveBeenCalled();
        expect(mockOutbox.reschedule).toHaveBeenCalled();
        expect(result.failed).toBe(1);
      });
    });

    it('reschedules a failed retry with an exponential backoff', async () => {
      const {
        GireveBroadcastRetryWorker,
      } = require('../GireveBroadcastRetryWorker');
      const { HttpMethod } = require('@zetra/citrineos-base');

      const mockLogger = {
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
      } as unknown as Logger<unknown>;

      const item = {
        id: 'uuid-2',
        partnerTenantPartnerId: 7,
        cpoCountryCode: 'FR',
        cpoPartyId: 'ZET',
        moduleId: ModuleId.Sessions,
        interfaceRole: InterfaceRole.RECEIVER,
        httpMethod: HttpMethod.Patch,
        resourceType: 'session',
        resourceId: 'sess-002',
        ocpiPath: '/FR/ZET/sess-002',
        payload: { id: 'sess-002' },
        attemptCount: 2,
        nextRetryAt: new Date().toISOString(),
      };

      const mockOutbox = {
        releaseStaleLocks: jest.fn().mockResolvedValue(0),
        claimDueRetries: jest.fn().mockResolvedValue([item]),
        markSent: jest.fn().mockResolvedValue(undefined),
        reschedule: jest.fn().mockResolvedValue(undefined),
      };

      const mockOcpiGraphqlClient = {
        request: jest.fn().mockResolvedValue({
          TenantPartners_by_pk: {
            id: 7,
            countryCode: 'FR',
            partyId: '007',
            awsSecretCertificateArn: null,
            partnerProfileOCPI: { credentials: { token: 'dummy' } },
          },
        }),
      };

      const worker = new GireveBroadcastRetryWorker(
        mockOutbox as any,
        mockLogger as any,
        { request: jest.fn().mockRejectedValue(new Error('non-2xx')) } as any,
        { request: jest.fn() } as any,
        { request: jest.fn() } as any,
        mockOcpiGraphqlClient as any,
      );

      const before = Date.now();
      const result = await worker.runOnce();

      expect(mockOutbox.markSent).not.toHaveBeenCalled();
      expect(mockOutbox.reschedule).toHaveBeenCalledWith(
        'uuid-2',
        3,
        expect.any(Date),
        expect.stringContaining('non-2xx'),
      );
      // 3rd failed attempt => 300 * 2^3 = 2400s (40 min)
      const nextRetryAt: Date = mockOutbox.reschedule.mock.calls[0][2];
      expect(nextRetryAt.getTime() - before).toBeGreaterThanOrEqual(
        2400 * 1000,
      );
      expect(nextRetryAt.getTime() - before).toBeLessThan(2410 * 1000);
      expect(result.failed).toBe(1);
    });
  });
});
