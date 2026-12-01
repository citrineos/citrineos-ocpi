// SPDX-FileCopyrightText: 2026 Contributors to the CitrineOS Project
//
// SPDX-License-Identifier: Apache-2.0

// Under __tests__ so vue-tsc (and the Docker build, whose context is apps/ocpi-monitor only)
// skips it: the fixture lives at the repo root, next to the backend's tests.
import { describe, expect, it } from 'vitest'
import fixture from '../../../../../Tests/fixtures/ocpiSessionIds.json'
import { ocpiSessionId } from '../ocpiSessionId'

describe('ocpiSessionId', () => {
  // Same cases as the backend's getOcpiSessionId (00_Base/src/util/OcpiObjectId.ts)
  it.each(fixture.cases)(
    'builds $sessionId like the backend',
    ({ countryCode, partyId, id, sessionId }) => {
      expect(ocpiSessionId({ countryCode, partyId }, id)).toBe(sessionId)
    },
  )

  it.each([
    null,
    undefined,
    { countryCode: null, partyId: 'ZET' },
    { countryCode: 'FR', partyId: null },
    { countryCode: 'FRA', partyId: 'ZET' },
    { countryCode: 'FR', partyId: 'ZETR' },
  ])('returns null without a complete and well-formed tenant (%p)', tenant => {
    expect(ocpiSessionId(tenant, 9876)).toBeNull()
  })
})
