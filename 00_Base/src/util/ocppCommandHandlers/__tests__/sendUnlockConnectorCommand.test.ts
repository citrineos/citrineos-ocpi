// SPDX-FileCopyrightText: 2025 Contributors to the CitrineOS Project
//
// SPDX-License-Identifier: Apache-2.0

// The handlers import the base barrel and citrineos-base (ESM-only under Jest's CJS
// runtime): stub what they use at runtime.
jest.mock('@zetra/citrineos-base', () => ({
  OCPPVersion: { OCPP1_6: 'ocpp1.6', OCPP2_0_1: 'ocpp2.0.1' },
}));
jest.mock('../../../index.js', () => ({
  CommandResultType: { FAILED: 'FAILED' },
  CommandType: { UNLOCK_CONNECTOR: 'UNLOCK_CONNECTOR' },
  ModuleId: { Commands: 'commands' },
  OcpiConfigToken: 'OcpiConfigToken',
}));
jest.mock('../../../config/ocpi.types.js', () => ({ AjvToken: 'AjvToken' }));
jest.mock('@zetra/citrineos-data', () => ({ OCPP2_0_1_Mapper: {} }));
jest.mock('../../../mapper/index.js', () => ({ TokensMapper: {} }));
jest.mock('../../../graphql/index.js', () => ({ OcpiGraphqlClient: class {} }));
jest.mock('../../../trigger/CommandsClientApi.js', () => ({
  CommandsClientApi: class {},
}));
jest.mock('../../security/keycloakClientCredentials.js', () => ({
  getKeycloakClientCredentialsToken: jest.fn(),
}));

import { OCPP2_0_1_CommandHandler } from '../OCPP2_0_1_CommandHandler';
import type { UnlockConnector } from '../../../model/UnlockConnector';

describe('OCPP 2.0.1 sendUnlockConnectorCommand', () => {
  const tenantPartner = { id: 3, tenant: { id: 1 } } as any;
  // Evses row ids differ from the EVSE numbers (evseTypeId) used in the published uid
  const chargingStation = {
    id: 'CS-A',
    evses: [
      { id: 1, evseTypeId: 2 },
      { id: 7, evseTypeId: 1 },
    ],
    connectors: [{ id: 45505, evseTypeConnectorId: 1 }],
  } as any;
  const config = {
    commands: {
      coreHeaders: {},
      ocpiBaseUrl: 'http://ocpi',
      ocpp2_0_1: { unlockConnectorRequestUrl: 'http://core/2.0.1/unlock' },
    },
  };

  it('targets the EVSE named by the uid {stationId}::{evseTypeId}', async () => {
    const handler = new OCPP2_0_1_CommandHandler();
    Object.assign(handler, { config });
    const sendOCPPMessage = jest
      .spyOn(handler as any, 'sendOCPPMessage')
      .mockResolvedValue(undefined);
    const unlockConnector: UnlockConnector = {
      response_url: 'https://emsp.example/commands/UNLOCK_CONNECTOR/1',
      location_id: 'FR*ZET*P000042',
      evse_uid: 'CS-A::1',
      connector_id: '45505',
    };

    await handler.sendUnlockConnectorCommand(
      unlockConnector,
      tenantPartner,
      chargingStation,
      'cmd-1',
    );

    expect(sendOCPPMessage.mock.calls[0][1]).toEqual({
      evseId: 1,
      connectorId: 1,
    });
  });
});
