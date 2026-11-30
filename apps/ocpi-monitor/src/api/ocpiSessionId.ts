// SPDX-FileCopyrightText: 2026 Contributors to the CitrineOS Project
//
// SPDX-License-Identifier: Apache-2.0

/**
 * OCPI Session.id we send to partners for a transaction. Same format as getOcpiSessionId
 * (00_Base/src/util/OcpiObjectId.ts): {country}*{party}*R{Transactions.id, at least 6 digits}.
 * Null when the tenant's country code or party id is missing.
 */
export function ocpiSessionId (
  tenant: { countryCode: string | null, partyId: string | null } | null | undefined,
  transactionDbId: number,
): string | null {
  if (!tenant?.countryCode || !tenant?.partyId) {
    return null
  }
  return `${tenant.countryCode}*${tenant.partyId}*R${String(transactionDbId).padStart(6, '0')}`
}
