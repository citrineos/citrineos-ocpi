// SPDX-FileCopyrightText: 2026 Contributors to the CitrineOS Project
//
// SPDX-License-Identifier: Apache-2.0

/**
 * OCPI Session.id we send to partners for a transaction. Same format as getOcpiSessionId
 * (00_Base/src/util/OcpiObjectId.ts): {country}*{party}*R{Transactions.id, at least 6 digits}.
 * Null when the tenant's country code or party id is missing or malformed: the backend
 * refuses to build an id then, so nothing was sent to partners.
 */
export function ocpiSessionId (
  tenant: { countryCode: string | null, partyId: string | null } | null | undefined,
  transactionDbId: number,
): string | null {
  if (!tenant?.countryCode || !tenant?.partyId) {
    return null
  }
  const prefix = `${tenant.countryCode}*${tenant.partyId}`.toUpperCase()
  if (!/^[A-Z]{2}\*[A-Z0-9]{3}$/.test(prefix)) {
    return null
  }
  return `${prefix}*R${String(transactionDbId).padStart(6, '0')}`
}
