// SPDX-FileCopyrightText: 2025 Contributors to the CitrineOS Project
//
// SPDX-License-Identifier: Apache-2.0

import { pathToRegexp, type Key } from 'path-to-regexp';
import {
  CONNECTOR_RECEIVER_ROUTE,
  EVSE_RECEIVER_ROUTE,
  LOCATION_RECEIVER_ROUTE,
} from '../module/locationRoutes.js';

// Same prefix and GET declaration order as LocationsModuleApi: @koa/router (path-to-regexp 6)
// dispatches a request to the first route whose regexp matches.
const PREFIX = '/:role(cpo|emsp)/:versionId/locations';
const GET_ROUTES: Array<[name: string, path: string]> = [
  ['receiver connector', CONNECTOR_RECEIVER_ROUTE],
  ['receiver evse', EVSE_RECEIVER_ROUTE],
  ['receiver location', LOCATION_RECEIVER_ROUTE],
  ['sender list', ''],
  ['sender location', '/:location_id'],
  ['sender evse', '/:location_id/:evse_uid'],
  ['sender connector', '/:location_id/:evse_uid/:connector_id'],
];

function firstMatch(
  url: string,
): { name: string; params: Record<string, string> } | undefined {
  for (const [name, path] of GET_ROUTES) {
    const keys: Key[] = [];
    const match = pathToRegexp(`${PREFIX}${path}`, keys).exec(url);
    if (match) {
      const params: Record<string, string> = {};
      keys.forEach((key, i) => {
        params[String(key.name)] = decodeURIComponent(match[i + 1]);
      });
      return { name, params };
    }
  }
  return undefined;
}

describe('Locations GET routes', () => {
  it('sends a Sender connector request to the Sender connector route', () => {
    expect(firstMatch('/cpo/2.2.1/locations/322/cp001::1/3')).toEqual({
      name: 'sender connector',
      params: expect.objectContaining({
        location_id: '322',
        evse_uid: 'cp001::1',
        connector_id: '3',
      }),
    });
  });

  it('matches a Sender connector request on an OCPI-format location id', () => {
    expect(
      firstMatch('/cpo/2.2.1/locations/FR*ZET*P000042/station-4-cpo::1/45505'),
    ).toEqual({
      name: 'sender connector',
      params: expect.objectContaining({
        location_id: 'FR*ZET*P000042',
        evse_uid: 'station-4-cpo::1',
        connector_id: '45505',
      }),
    });
  });

  it('keeps Sender location and evse requests on their routes', () => {
    expect(firstMatch('/cpo/2.2.1/locations/FR*ZET*P000042')?.name).toBe(
      'sender location',
    );
    expect(firstMatch('/cpo/2.2.1/locations/1711/station-4-cpo::1')?.name).toBe(
      'sender evse',
    );
    expect(firstMatch('/cpo/2.2.1/locations')?.name).toBe('sender list');
  });

  it('still sends Receiver requests to the Receiver routes, case-insensitively', () => {
    expect(firstMatch('/emsp/2.2.1/locations/FR/107/LOC1')).toEqual({
      name: 'receiver location',
      params: expect.objectContaining({
        country_code: 'FR',
        party_id: '107',
        location_id: 'LOC1',
      }),
    });
    expect(firstMatch('/emsp/2.2.1/locations/fr/zet/LOC1/3256')?.name).toBe(
      'receiver evse',
    );
    expect(firstMatch('/cpo/2.2.1/locations/BE/BEC/LOC1/3256/1')?.name).toBe(
      'receiver connector',
    );
  });
});
