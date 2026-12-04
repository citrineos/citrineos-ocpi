// SPDX-FileCopyrightText: 2025 Contributors to the CitrineOS Project
//
// SPDX-License-Identifier: Apache-2.0

// @zetra/citrineos-base is ESM-only and Jest's CJS runtime cannot parse it
// (see SessionMapper.test.ts): stub the enums the mappers use.
jest.mock('@zetra/citrineos-base', () => ({
  OCPP2_0_1: {
    MeasurandEnumType: {
      Current_Import: 'Current.Import',
      Energy_Active_Import_Register: 'Energy.Active.Import.Register',
      SoC: 'SoC',
    },
  },
  ChargingStateEnum: { EVConnected: 'EVConnected' },
}));
jest.mock('../../services/LocationsService', () => ({
  LocationsService: class {},
}));
jest.mock('../../graphql/index', () => ({ OcpiGraphqlClient: class {} }));

import type { TariffDto, TransactionDto } from '@zetra/citrineos-base';
import type { ILogObj } from 'tslog';
import { Logger } from 'tslog';
import { CdrMapper } from '../CdrMapper';
import { SessionMapper } from '../SessionMapper';
import { LocationMapper } from '../LocationMapper';
import { TokensMapper } from '../TokensMapper';
import { TariffMapper } from '../TariffMapper';
import type { LocationDTO } from '../../model/DTO/LocationDTO';
import type { TokenDTO } from '../../model/DTO/TokenDTO';
import type { LocationsService } from '../../services/LocationsService';
import type { OcpiGraphqlClient } from '../../graphql';

/**
 * Session and CDR ids (TECH-2907): FR*ZET*R{Transactions.id} / FR*ZET*F{Transactions.id}.
 * The OCPP transactionId only is unique per station, so two stations can both send "1".
 */
describe('CdrMapper.mapTransactionsToCdrs ids', () => {
  const logger = new Logger<ILogObj>({ type: 'hidden' });
  const graphqlClient = { request: jest.fn() };
  const sessionMapper = new SessionMapper(
    logger,
    {} as LocationsService,
    graphqlClient as unknown as OcpiGraphqlClient,
  );
  const cdrMapper = new CdrMapper(
    logger,
    {} as LocationsService,
    graphqlClient as unknown as OcpiGraphqlClient,
    sessionMapper,
  );

  const tariffA = {
    id: 7,
    currency: 'EUR',
    ocpiTariffId: 'FR*ZET*T000007',
  } as unknown as TariffDto;
  const tariffB = {
    id: 8,
    currency: 'EUR',
    ocpiTariffId: 'FR*ZET*T000008',
  } as unknown as TariffDto;

  // Location, token and tariff are inline, as GET_TRANSACTION_FOR_BROADCAST_QUERY returns
  // them: the mapper's own builders index them, with no GraphQL lookup.
  const transaction = (
    id: number,
    stationId: string,
    locationId: string,
    tariff: TariffDto,
  ): TransactionDto =>
    ({
      id,
      // Same OCPP transactionId on both stations
      transactionId: '1',
      tenant: { countryCode: 'FR', partyId: 'ZET' },
      stationId,
      evseId: 1,
      connectorId: 1,
      isActive: false,
      totalKwh: 6,
      startTime: '2026-10-29T10:00:00.000Z',
      endTime: '2026-10-29T11:00:00.000Z',
      updatedAt: '2026-10-29T11:00:00.000Z',
      meterValues: [],
      location: {
        id: locationId,
        chargingPool: [{ id: stationId, evses: [{ id: 1, evseTypeId: 1 }] }],
      },
      authorization: { idToken: 'TOKEN' },
      tariff,
    }) as unknown as TransactionDto;
  const location = (id: string, stationId: string): LocationDTO =>
    ({
      id,
      country_code: 'FR',
      party_id: 'ZET',
      name: id,
      address: '1 rue de la Paix',
      city: 'Paris',
      postal_code: '75001',
      country: 'FRA',
      coordinates: { latitude: '48.8', longitude: '2.3' },
      evses: [
        {
          uid: `${stationId}::1`,
          evse_id: `FR*ZET*E${id}`,
          connectors: [
            {
              id: '1',
              standard: 'IEC_62196_T2',
              format: 'SOCKET',
              power_type: 'AC_3_PHASE',
            },
          ],
        },
      ],
    }) as unknown as LocationDTO;
  const token = { uid: 'TOKEN', type: 'RFID' } as unknown as TokenDTO;

  const transactions = [
    transaction(9876, 'CS-A', 'LOC-A', tariffA),
    transaction(9877, 'CS-B', 'LOC-B', tariffB),
  ];

  beforeEach(() => {
    // Only the per-object mappers are stubbed. The context maps (locations, tokens, tariffs,
    // OCPI tariffs) are built by the real BaseTransactionMapper code under test.
    jest
      .spyOn(LocationMapper, 'fromGraphql')
      .mockImplementation((raw) =>
        location(
          String(raw.id),
          (raw as unknown as { chargingPool: Array<{ id: string }> })
            .chargingPool[0].id,
        ),
      );
    jest.spyOn(TokensMapper, 'toDto').mockReturnValue(token);
    jest.spyOn(TariffMapper, 'mapForSender').mockImplementation(
      (raw) =>
        ({
          id: (raw as { ocpiTariffId: string }).ocpiTariffId,
        }) as never,
    );
    // getOcpiTariffsForTransactions reloads each tariff by id
    graphqlClient.request.mockImplementation(
      async (_query: unknown, variables: { id: number }) => ({
        Tariffs: [variables.id === 7 ? tariffA : tariffB],
      }),
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('builds the CDR id from Transactions.id, without the location suffix', async () => {
    const cdrs = await cdrMapper.mapTransactionsToCdrs(transactions);

    expect(cdrs.map((cdr) => cdr.id)).toEqual([
      'FR*ZET*F009876',
      'FR*ZET*F009877',
    ]);
  });

  it("gives the CDR its session's id as session_id, with the same number", async () => {
    const [sessions, cdrs] = await Promise.all([
      sessionMapper.mapTransactionsToSessions(transactions),
      cdrMapper.mapTransactionsToCdrs(transactions),
    ]);

    expect(sessions.map((session) => session.id)).toEqual([
      'FR*ZET*R009876',
      'FR*ZET*R009877',
    ]);
    expect(cdrs.map((cdr) => cdr.session_id)).toEqual(
      sessions.map((session) => session.id),
    );
  });

  // TECH-2908: a tariff never published cannot be embedded, but the CDR (billing) must still go.
  it('sends the CDR without tariffs, and logs it, when its tariff has no OCPI id', async () => {
    const unpublished = {
      ...tariffB,
      ocpiTariffId: null,
    } as unknown as TariffDto;
    graphqlClient.request.mockImplementation(
      async (_query: unknown, variables: { id: number }) => ({
        Tariffs: [variables.id === 7 ? tariffA : unpublished],
      }),
    );
    const error = jest.spyOn(logger, 'error');

    const cdrs = await cdrMapper.mapTransactionsToCdrs([
      transaction(9876, 'CS-A', 'LOC-A', tariffA),
      transaction(9877, 'CS-B', 'LOC-B', unpublished),
    ]);

    expect(cdrs.map((cdr) => cdr.id)).toEqual([
      'FR*ZET*F009876',
      'FR*ZET*F009877',
    ]);
    expect(cdrs.map((cdr) => cdr.tariffs?.map((tariff) => tariff.id))).toEqual([
      ['FR*ZET*T000007'],
      undefined,
    ]);
    expect(TariffMapper.mapForSender).not.toHaveBeenCalledWith(unpublished);
    expect(error).toHaveBeenCalledWith(
      expect.stringMatching(
        /Session FR\*ZET\*R009877: tariff 8 has no ocpiTariffId/,
      ),
    );
  });

  it('keeps the context of each transaction when two stations send the same transactionId', async () => {
    // Keyed by the OCPP transactionId ('1' twice), the maps would hold only CS-B's
    // location and tariff, and both CDRs would get them.
    const cdrs = await cdrMapper.mapTransactionsToCdrs(transactions);

    expect(cdrs.map((cdr) => cdr.cdr_location.id)).toEqual(['LOC-A', 'LOC-B']);
    expect(cdrs.map((cdr) => cdr.cdr_location.evse_uid)).toEqual([
      'CS-A::1',
      'CS-B::1',
    ]);
    expect(cdrs.map((cdr) => cdr.tariffs?.map((tariff) => tariff.id))).toEqual([
      ['FR*ZET*T000007'],
      ['FR*ZET*T000008'],
    ]);
  });
});
