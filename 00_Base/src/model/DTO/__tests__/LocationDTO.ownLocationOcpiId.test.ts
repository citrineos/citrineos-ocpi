// SPDX-FileCopyrightText: 2025 Contributors to the CitrineOS Project
//
// SPDX-License-Identifier: Apache-2.0

import { OWN_LOCATION_ID_FILTER, OWN_LOCATION_OCPI_ID } from '../LocationDTO';

describe('OWN_LOCATION_OCPI_ID', () => {
  it('publishes the ocpiId patterm filled', () => {
    expect(OWN_LOCATION_OCPI_ID({ id: 42, ocpiId: 'FR*ZET*P000042' })).toBe(
      'FR*ZET*P000042',
    );
  });

  it.each([null, undefined, ''])(
    'keeps the row id of a location whose ocpiId is %p',
    (ocpiId) => {
      expect(OWN_LOCATION_OCPI_ID({ id: 42, ocpiId })).toBe('42');
    },
  );

  it('throws on a location with neither', () => {
    expect(() => OWN_LOCATION_OCPI_ID({})).toThrow(
      'Own location has neither an ocpiId nor an id',
    );
  });
});

describe('OWN_LOCATION_ID_FILTER', () => {
  it('matches a published ocpiId only on ocpiId', () => {
    expect(OWN_LOCATION_ID_FILTER('FR*ZET*P000042')).toEqual({
      ocpiId: { _eq: 'FR*ZET*P000042' },
    });
  });

  it('also matches a row id on a location still published under it', () => {
    expect(OWN_LOCATION_ID_FILTER('42')).toEqual({
      _or: [
        { ocpiId: { _eq: '42' } },
        { ocpiId: { _is_null: true }, id: { _eq: 42 } },
      ],
    });
  });

  it('never casts an id beyond the Int range', () => {
    expect(OWN_LOCATION_ID_FILTER('12345678901')).toEqual({
      ocpiId: { _eq: '12345678901' },
    });
  });
});
