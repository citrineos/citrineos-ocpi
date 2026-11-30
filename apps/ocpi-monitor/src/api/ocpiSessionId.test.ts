// SPDX-FileCopyrightText: 2026 Contributors to the CitrineOS Project
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from 'vitest'
import { ocpiSessionId } from './ocpiSessionId'

describe('ocpiSessionId', () => {
  it('builds the id sent to partners from the tenant and Transactions.id', () => {
    expect(ocpiSessionId({ countryCode: 'FR', partyId: 'ZET' }, 9876)).toBe(
      'FR*ZET*R009876',
    )
  })

  it('does not truncate ids longer than 6 digits', () => {
    expect(ocpiSessionId({ countryCode: 'FR', partyId: 'ZET' }, 12_345_678)).toBe(
      'FR*ZET*R12345678',
    )
  })

  it.each([null, undefined, { countryCode: null, partyId: 'ZET' }, { countryCode: 'FR', partyId: null }])(
    'returns null without a complete tenant (%p)',
    tenant => {
      expect(ocpiSessionId(tenant, 9876)).toBeNull()
    },
  )
})
