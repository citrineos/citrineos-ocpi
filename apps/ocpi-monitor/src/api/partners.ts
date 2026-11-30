// SPDX-FileCopyrightText: 2026 Contributors to the CitrineOS Project
//
// SPDX-License-Identifier: Apache-2.0

import type {
  CdrFinancials,
  CpoPartnerDetail,
  CurrencyAmount,
  EmspPartnerDetail,
  OcpiCdrReceived,
  OcpiCdrSent,
  OcpiLocationReceived,
  OcpiSessionReceived,
  OcpiSessionSent,
  OcpiTariffReceived,
  PartnerOverview,
  PartnerRoleCounts,
  RecentSession,
  RecentSessionsPage,
} from '@/types/partner'
import { graphqlRequest } from './graphql.js'
import { fetchMappedSessionsForPartner } from './ocpiSender'
import { ocpiSessionId } from './ocpiSessionId'
import {
  fetchPartnerIdentities,
  fetchPartnerIdentity,
  type PartnerIdentity,
} from './partnerIdentity'
import { latestCdrByKey, sentCdrByTransactionDbId } from './sessionCdrLink'

export interface AggregateCount {
  aggregate: { count: number } | null
}

export function countOf (agg: AggregateCount | undefined): number {
  return agg?.aggregate?.count ?? 0
}

function mapIdentity (
  row: { id: number, countryCode: string, partyId: string },
  identity: PartnerIdentity | undefined,
): Pick<
  PartnerOverview,
  'id' | 'countryCode' | 'partyId' | 'role' | 'name' | 'website'
> {
  const role = identity?.role ?? 'OTHER'
  const name
    = identity?.businessDetails?.name ?? `${row.countryCode}/${row.partyId}`

  return {
    id: row.id,
    countryCode: row.countryCode,
    partyId: row.partyId,
    role,
    name,
    website: identity?.businessDetails?.website,
  }
}

function emptyMetrics (): Pick<
  PartnerOverview,
  | 'locationCount'
  | 'tariffCount'
  | 'cdrCount'
  | 'tokenCount'
  | 'sessionCount'
  | 'sessionsSentCount'
  | 'cdrsSentCount'
> {
  return {
    locationCount: 0,
    tariffCount: 0,
    cdrCount: 0,
    tokenCount: 0,
    sessionCount: 0,
    sessionsSentCount: 0,
    cdrsSentCount: 0,
  }
}

export function iso (value: unknown): string | null {
  if (value == null) {
    return null
  }
  try {
    return new Date(value as string).toISOString()
  } catch {
    return String(value)
  }
}

export function num (value: unknown): number | null {
  if (value == null || value === '') {
    return null
  }
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

const EMSP_PARTNERS_QUERY = `
  query EmspPartnersOverview {
    TenantPartners(order_by: [{ countryCode: asc }, { partyId: asc }]) {
      id
      countryCode
      partyId
      Tariffs_aggregate {
        aggregate {
          count
        }
      }
      Sessions_aggregate {
        aggregate {
          count
        }
      }
      FromCdrs_aggregate {
        aggregate {
          count
        }
      }
    }
    Locations(where: { ownerTenantPartnerId: { _is_null: false } }) {
      ownerTenantPartnerId
    }
  }
`

interface EmspPartnersQueryResult {
  TenantPartners: Array<{
    id: number
    countryCode: string
    partyId: string
    Tariffs_aggregate: AggregateCount
    Sessions_aggregate: AggregateCount
    FromCdrs_aggregate: AggregateCount
  }>
  Locations: Array<{ ownerTenantPartnerId: number | null }>
}

/**
 * EMSP view: direct (peer-to-peer) CPO partners only — a CPO connection
 * with no hub in between. HUB-role partners have their own view/api/hub.ts,
 * since a hub relays many roaming CPOs behind a single connection.
 * Sessions/CDRs here are received rows stored under tenantPartnerId.
 */
export async function fetchEmspPartners (): Promise<PartnerOverview[]> {
  const [data, identities] = await Promise.all([
    graphqlRequest<EmspPartnersQueryResult>(EMSP_PARTNERS_QUERY),
    fetchPartnerIdentities(),
  ])
  const identityById = new Map(
    identities.map(identity => [identity.id, identity]),
  )

  const locationCounts = new Map<number, number>()
  for (const location of data.Locations) {
    const partnerId = location.ownerTenantPartnerId
    if (partnerId == null) {
      continue
    }
    locationCounts.set(partnerId, (locationCounts.get(partnerId) ?? 0) + 1)
  }

  return data.TenantPartners.map(row => ({
    ...mapIdentity(row, identityById.get(row.id)),
    ...emptyMetrics(),
    locationCount: locationCounts.get(row.id) ?? 0,
    tariffCount: countOf(row.Tariffs_aggregate),
    sessionCount: countOf(row.Sessions_aggregate),
    cdrCount: countOf(row.FromCdrs_aggregate),
  })).filter(partner => partner.role === 'CPO')
}

const EMSP_PARTNER_DETAIL_QUERY = `
  query EmspPartnerDetail($id: Int!) {
    TenantPartners_by_pk(id: $id) {
      id
      countryCode
      partyId
      Tariffs_aggregate {
        aggregate {
          count
        }
      }
      Sessions_aggregate {
        aggregate {
          count
          sum {
            kwh
          }
        }
      }
      FromCdrs_aggregate {
        aggregate {
          count
        }
      }
    }
    Locations(
      where: { ownerTenantPartnerId: { _eq: $id } }
      order_by: { id: asc }
    ) {
      id
      ocpiId
      name
      address
      city
      country
      coordinates
      updatedAt
      ChargingStations_aggregate {
        aggregate {
          count
        }
      }
    }
    Tariffs(where: { tenantPartnerId: { _eq: $id } }, order_by: { id: asc }) {
      id
      ocpiTariffId
      currency
      taxRate
      startDateTime
      endDateTime
    }
    Sessions(where: { tenantPartnerId: { _eq: $id } }, order_by: { id: asc }) {
      id
      ocpiSessionId
      status
      startDateTime
      endDateTime
      kwh
      totalCost
      currency
      lastUpdated
    }
    Cdrs(where: { fromTenantPartnerId: { _eq: $id } }, order_by: { id: asc }) {
      id
      ocpiCdrId
      sessionId
      startDateTime
      endDateTime
      totalEnergy
      totalCost
      currency
      lastUpdated
    }
  }
`

interface EmspPartnerDetailQueryResult {
  TenantPartners_by_pk: {
    id: number
    countryCode: string
    partyId: string
    Tariffs_aggregate: AggregateCount
    Sessions_aggregate: {
      aggregate: { count: number, sum: { kwh: number | null } | null } | null
    }
    FromCdrs_aggregate: AggregateCount
  } | null
  Locations: Array<{
    id: number
    ocpiId: string
    name: string | null
    address: string
    city: string
    country: string
    coordinates: { type: string, coordinates: [number, number] } | null
    updatedAt: string | null
    ChargingStations_aggregate: AggregateCount
  }>
  Tariffs: Array<{
    id: number
    ocpiTariffId: string | null
    currency: string
    taxRate: number | null
    startDateTime: string | null
    endDateTime: string | null
  }>
  Sessions: Array<{
    id: number
    ocpiSessionId: string
    status: string | null
    startDateTime: string
    endDateTime: string | null
    kwh: number | null
    totalCost: unknown
    currency: string
    lastUpdated: string
  }>
  Cdrs: Array<{
    id: number
    ocpiCdrId: string
    sessionId: string | null
    startDateTime: string
    endDateTime: string
    totalEnergy: number
    totalCost: unknown
    currency: string
    lastUpdated: string
  }>
}

/**
 * EMSP view detail: locations/sessions/CDRs actually received and stored for
 * this CPO/HUB partner (ownerTenantPartnerId / tenantPartnerId / fromTenantPartnerId) —
 * no OCPI sender GET involved, this is what we pulled/received and persisted.
 */
export async function fetchEmspPartnerDetail (
  partnerId: number,
): Promise<EmspPartnerDetail | null> {
  const [data, identity] = await Promise.all([
    graphqlRequest<EmspPartnerDetailQueryResult>(EMSP_PARTNER_DETAIL_QUERY, {
      id: partnerId,
    }),
    fetchPartnerIdentity(partnerId),
  ])

  const row = data.TenantPartners_by_pk
  if (!row) {
    return null
  }

  const partner: PartnerOverview = {
    ...mapIdentity(row, identity ?? undefined),
    ...emptyMetrics(),
    locationCount: data.Locations.length,
    tariffCount: countOf(row.Tariffs_aggregate),
    sessionCount: countOf(row.Sessions_aggregate),
    cdrCount: countOf(row.FromCdrs_aggregate),
  }

  const locations: OcpiLocationReceived[] = data.Locations.map(loc => ({
    id: loc.id,
    ocpiId: loc.ocpiId,
    name: loc.name,
    address: loc.address,
    city: loc.city,
    country: loc.country,
    evseCount: countOf(loc.ChargingStations_aggregate),
    // GeoJSON Point: coordinates = [longitude, latitude]
    latitude: num(loc.coordinates?.coordinates?.[1]),
    longitude: num(loc.coordinates?.coordinates?.[0]),
    lastUpdated: iso(loc.updatedAt),
  }))

  const tariffs: OcpiTariffReceived[] = data.Tariffs.map(t => ({
    id: t.id,
    ocpiTariffId: t.ocpiTariffId,
    currency: t.currency,
    taxRate: num(t.taxRate),
    startDateTime: iso(t.startDateTime),
    endDateTime: iso(t.endDateTime),
  }))

  const sessions: OcpiSessionReceived[] = data.Sessions.map(session => ({
    id: session.id,
    ocpiSessionId: session.ocpiSessionId,
    status: session.status,
    startDateTime: iso(session.startDateTime),
    endDateTime: iso(session.endDateTime),
    kwh: num(session.kwh),
    totalCost: session.totalCost,
    currency: session.currency,
    lastUpdated: iso(session.lastUpdated),
  }))

  const cdrs: OcpiCdrReceived[] = data.Cdrs.map(cdr => ({
    id: cdr.id,
    ocpiCdrId: cdr.ocpiCdrId,
    sessionId: cdr.sessionId,
    startDateTime: iso(cdr.startDateTime),
    endDateTime: iso(cdr.endDateTime),
    totalEnergy: num(cdr.totalEnergy),
    totalCost: cdr.totalCost,
    currency: cdr.currency,
    lastUpdated: iso(cdr.lastUpdated),
  }))

  return {
    partner,
    locations,
    tariffs,
    sessions,
    cdrs,
    totalKwh: row.Sessions_aggregate.aggregate?.sum?.kwh ?? 0,
  }
}

const CPO_PARTNERS_QUERY = `
  query CpoPartnersOverview {
    TenantPartners(order_by: [{ countryCode: asc }, { partyId: asc }]) {
      id
      countryCode
      partyId
      Authorizations_aggregate {
        aggregate {
          count
        }
      }
      ToCdrs_aggregate {
        aggregate {
          count
        }
      }
    }
  }
`

interface CpoPartnersQueryResult {
  TenantPartners: Array<{
    id: number
    countryCode: string
    partyId: string
    Authorizations_aggregate: AggregateCount
    ToCdrs_aggregate: AggregateCount
  }>
}

// Sessions we send as CPO are mapped from Transactions, not the Sessions table.
// Counted server-side (per partner, via aliased aggregates) instead of pulling every
// Transaction row into JS — Transactions is unbounded and keeps growing.
function buildCpoTransactionCountsQuery (partnerIds: number[]): string {
  const fields = partnerIds
    .map(
      id => `
    allTx_${id}: Transactions_aggregate(
      where: { Authorization: { tenantPartnerId: { _eq: ${id} } } }
    ) {
      aggregate {
        count
      }
    }
    endedTx_${id}: Transactions_aggregate(
      where: {
        endTime: { _is_null: false }
        Authorization: { tenantPartnerId: { _eq: ${id} } }
      }
    ) {
      aggregate {
        count
      }
    }
  `,
    )
    .join('\n')

  return `query CpoPartnersTransactionCounts {${fields}}`
}

type CpoTransactionCountsQueryResult = Record<string, AggregateCount>

/**
 * CPO view: direct (peer-to-peer) eMSP partners only — an eMSP connection
 * with no hub in between. HUB-role partners have their own view/api/hub.ts.
 * Tokens + transactions we map/send as OCPI sessions/CDRs.
 */
export async function fetchCpoPartners (): Promise<PartnerOverview[]> {
  const [data, identities] = await Promise.all([
    graphqlRequest<CpoPartnersQueryResult>(CPO_PARTNERS_QUERY),
    fetchPartnerIdentities(),
  ])
  const identityById = new Map(
    identities.map(identity => [identity.id, identity]),
  )

  const partnerIds = data.TenantPartners.map(row => row.id)
  const txCounts
    = partnerIds.length > 0
      ? await graphqlRequest<CpoTransactionCountsQueryResult>(
          buildCpoTransactionCountsQuery(partnerIds),
        )
      : {}

  return data.TenantPartners.map(row => {
    const ended = countOf(txCounts[`endedTx_${row.id}`])
    return {
      ...mapIdentity(row, identityById.get(row.id)),
      ...emptyMetrics(),
      tokenCount: countOf(row.Authorizations_aggregate),
      sessionCount: ended,
      // Mapped from transactions (SessionBroadcaster / sender GET), not Sessions table
      sessionsSentCount: countOf(txCounts[`allTx_${row.id}`]),
      // CDRs actually stored in our DB and sent to this partner (Cdrs.toTenantPartnerId)
      cdrsSentCount: countOf(row.ToCdrs_aggregate),
      cdrCount: ended,
    }
  }).filter(partner => partner.role === 'EMSP')
}

const CPO_PARTNER_DETAIL_QUERY = `
  query CpoPartnerDetail($id: Int!) {
    TenantPartners_by_pk(id: $id) {
      id
      countryCode
      partyId
      Authorizations_aggregate {
        aggregate {
          count
        }
      }
      ToCdrs_aggregate {
        aggregate {
          count
        }
      }
      Tenant {
        countryCode
        partyId
      }
    }
    allTx: Transactions_aggregate(
      where: { Authorization: { tenantPartnerId: { _eq: $id } } }
    ) {
      aggregate {
        count
      }
    }
    endedTx: Transactions_aggregate(
      where: {
        endTime: { _is_null: false }
        Authorization: { tenantPartnerId: { _eq: $id } }
      }
    ) {
      aggregate {
        count
      }
    }
  }
`

interface CpoPartnerDetailQueryResult {
  TenantPartners_by_pk: {
    id: number
    countryCode: string
    partyId: string
    Authorizations_aggregate: AggregateCount
    ToCdrs_aggregate: AggregateCount
    Tenant: { countryCode: string, partyId: string } | null
  } | null
  allTx: AggregateCount
  endedTx: AggregateCount
}

export function sessionFromOcpi (
  payload: Record<string, unknown>,
  index: number,
): OcpiSessionSent {
  return {
    id: index + 1,
    ocpiSessionId: String(payload.id ?? ''),
    status: payload.status == null ? null : String(payload.status),
    startDateTime: iso(payload.start_date_time),
    endDateTime: iso(payload.end_date_time),
    kwh: num(payload.kwh),
    totalCost: payload.total_cost ?? null,
    lastUpdated: iso(payload.last_updated),
    countryCode: String(payload.country_code ?? ''),
    partyId: String(payload.party_id ?? ''),
    ocpiJson: payload,
  }
}

const CPO_STORED_CDRS_QUERY = `
  query CpoStoredCdrs($toTenantPartnerId: Int!) {
    Cdrs(
      where: { toTenantPartnerId: { _eq: $toTenantPartnerId } }
      order_by: { id: asc }
    ) {
      id
      ocpiCdrId
      countryCode
      partyId
      startDateTime
      endDateTime
      sessionId
      cdrToken
      authMethod
      authorizationReference
      cdrLocation
      meterId
      currency
      tariffs
      chargingPeriods
      signedData
      totalCost
      totalFixedCost
      totalEnergy
      totalEnergyCost
      totalTime
      totalTimeCost
      totalParkingTime
      totalParkingCost
      totalReservationCost
      remark
      invoiceReferenceId
      credit
      creditReferenceId
      homeChargingCompensation
      lastUpdated
    }
  }
`

export interface StoredCdrRow {
  id: number
  ocpiCdrId: string
  countryCode: string
  partyId: string
  startDateTime: string
  endDateTime: string
  sessionId: string | null
  cdrToken: Record<string, unknown>
  authMethod: string
  authorizationReference: string | null
  cdrLocation: Record<string, unknown>
  meterId: string | null
  currency: string
  tariffs: unknown[] | null
  chargingPeriods: unknown[]
  signedData: Record<string, unknown> | null
  totalCost: unknown
  totalFixedCost: unknown
  totalEnergy: number
  totalEnergyCost: unknown
  totalTime: number
  totalTimeCost: unknown
  totalParkingTime: number | null
  totalParkingCost: unknown
  totalReservationCost: unknown
  remark: string | null
  invoiceReferenceId: string | null
  credit: boolean | null
  creditReferenceId: string | null
  homeChargingCompensation: boolean | null
  lastUpdated: string
}

interface StoredCdrsQueryResult {
  Cdrs: StoredCdrRow[]
}

/**
 * Rebuild the OCPI-wire CDR shape from a stored row — mirrors CdrMapper.mapCdrReceiver
 * (00_Base/src/mapper/CdrMapper.ts), the same mapper used to serve this CDR to the eMSP.
 */
export function cdrFromStoredRow (row: StoredCdrRow): OcpiCdrSent {
  const ocpiJson: Record<string, unknown> = {
    country_code: row.countryCode,
    party_id: row.partyId,
    id: row.ocpiCdrId,
    start_date_time: row.startDateTime,
    end_date_time: row.endDateTime,
    session_id: row.sessionId ?? undefined,
    cdr_token: row.cdrToken,
    auth_method: row.authMethod,
    authorization_reference: row.authorizationReference ?? undefined,
    cdr_location: row.cdrLocation,
    meter_id: row.meterId ?? undefined,
    currency: row.currency,
    tariffs: row.tariffs ?? undefined,
    charging_periods: row.chargingPeriods,
    signed_data: row.signedData ?? undefined,
    total_cost: row.totalCost,
    total_fixed_cost: row.totalFixedCost ?? undefined,
    total_energy: row.totalEnergy,
    total_energy_cost: row.totalEnergyCost ?? undefined,
    total_time: row.totalTime,
    total_time_cost: row.totalTimeCost ?? undefined,
    total_parking_time: row.totalParkingTime ?? undefined,
    total_parking_cost: row.totalParkingCost ?? undefined,
    total_reservation_cost: row.totalReservationCost ?? undefined,
    remark: row.remark ?? undefined,
    invoice_reference_id: row.invoiceReferenceId ?? undefined,
    credit: row.credit ?? undefined,
    credit_reference_id: row.creditReferenceId ?? undefined,
    home_charging_compensation: row.homeChargingCompensation ?? undefined,
    last_updated: row.lastUpdated,
  }

  return {
    id: row.id,
    ocpiCdrId: row.ocpiCdrId,
    sessionId: row.sessionId,
    startDateTime: iso(row.startDateTime),
    endDateTime: iso(row.endDateTime),
    totalEnergy: num(row.totalEnergy),
    totalCost: row.totalCost,
    lastUpdated: iso(row.lastUpdated),
    countryCode: row.countryCode,
    partyId: row.partyId,
    ocpiJson,
  }
}

async function fetchStoredCdrsForPartner (
  partnerId: number,
): Promise<OcpiCdrSent[]> {
  const data = await graphqlRequest<StoredCdrsQueryResult>(
    CPO_STORED_CDRS_QUERY,
    { toTenantPartnerId: partnerId },
  )
  return data.Cdrs.map(row => cdrFromStoredRow(row))
}

/**
 * Partner detail for CPO view: sessions as mapped live by SessionMapper via OCPI
 * sender GET; CDRs as actually stored in our DB when sent to this partner.
 */
export async function fetchCpoPartnerDetail (
  partnerId: number,
): Promise<CpoPartnerDetail | null> {
  const [data, identity] = await Promise.all([
    graphqlRequest<CpoPartnerDetailQueryResult>(CPO_PARTNER_DETAIL_QUERY, {
      id: partnerId,
    }),
    fetchPartnerIdentity(partnerId),
  ])

  const row = data.TenantPartners_by_pk
  if (!row) {
    return null
  }

  const ended = countOf(data.endedTx)
  const partner: PartnerOverview = {
    ...mapIdentity(row, identity ?? undefined),
    ...emptyMetrics(),
    tokenCount: countOf(row.Authorizations_aggregate),
    sessionCount: ended,
    sessionsSentCount: countOf(data.allTx),
    cdrsSentCount: countOf(row.ToCdrs_aggregate),
    cdrCount: ended,
  }

  const cdrsSent = await fetchStoredCdrsForPartner(partnerId)

  if (!row.Tenant) {
    return {
      partner,
      sessionsSent: [],
      cdrsSent,
    }
  }

  try {
    const sessions = await fetchMappedSessionsForPartner(partnerId)

    return {
      partner,
      sessionsSent: sessions.map((session, index) =>
        sessionFromOcpi(session, index),
      ),
      cdrsSent,
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new Error(
      `Could not load mapped sessions via OCPI sender GET: ${message}`,
    )
  }
}

/** Home dashboard: how many partners per OCPI role. */
export async function fetchPartnerRoleCounts (): Promise<PartnerRoleCounts> {
  const identities = await fetchPartnerIdentities()

  const counts: PartnerRoleCounts = {
    total: identities.length,
    cpo: 0,
    emsp: 0,
    hub: 0,
    other: 0,
  }

  for (const identity of identities) {
    switch (identity.role) {
      case 'CPO': {
        counts.cpo += 1
        break
      }
      case 'EMSP': {
        counts.emsp += 1
        break
      }
      case 'HUB': {
        counts.hub += 1
        break
      }
      default: {
        counts.other += 1
      }
    }
  }

  return counts
}

const CDR_FINANCIALS_QUERY = `
  query CdrFinancials($from: timestamptz!, $to: timestamptz!) {
    earned: Cdrs(
      where: {
        toTenantPartnerId: { _is_null: false }
        endDateTime: { _gte: $from, _lte: $to }
      }
    ) {
      currency
      totalCost
    }
    owed: Cdrs(
      where: {
        fromTenantPartnerId: { _is_null: false }
        endDateTime: { _gte: $from, _lte: $to }
      }
    ) {
      currency
      totalCost
    }
  }
`

interface CdrFinancialsQueryResult {
  earned: Array<{ currency: string, totalCost: unknown }>
  owed: Array<{ currency: string, totalCost: unknown }>
}

export function amountOf (totalCost: unknown): number {
  if (typeof totalCost === 'number') {
    return totalCost
  }
  if (totalCost != null && typeof totalCost === 'object') {
    const price = totalCost as { incl_vat?: number | null, excl_vat?: number }
    return price.incl_vat ?? price.excl_vat ?? 0
  }
  return 0
}

function sumByCurrency (
  rows: Array<{ currency: string, totalCost: unknown }>,
): CurrencyAmount[] {
  const totals = new Map<string, number>()
  for (const row of rows) {
    totals.set(
      row.currency,
      (totals.get(row.currency) ?? 0) + amountOf(row.totalCost),
    )
  }
  return [...totals.entries()].map(([currency, amount]) => ({
    currency,
    amount,
  }))
}

/**
 * Home dashboard: cumulative CDR money earned (sent to eMSPs) vs owed
 * (received from CPOs) within a date range, summed per currency.
 */
export async function fetchCdrFinancials (
  from: string,
  to: string,
): Promise<CdrFinancials> {
  const data = await graphqlRequest<CdrFinancialsQueryResult>(
    CDR_FINANCIALS_QUERY,
    { from, to },
  )

  return {
    earned: sumByCurrency(data.earned),
    owed: sumByCurrency(data.owed),
  }
}

const RECEIVED_SESSIONS_PAGE_QUERY = `
  query ReceivedSessionsPage($limit: Int!, $offset: Int!) {
    rows: Sessions(
      where: { tenantPartnerId: { _is_null: false } }
      order_by: [{ lastUpdated: desc_nulls_last }, { id: desc }]
      limit: $limit
      offset: $offset
    ) {
      id
      ocpiSessionId
      tenantPartnerId
      roamingPartnerId
      status
      startDateTime
      kwh
      totalCost
      currency
      lastUpdated
      cdrToken
      TenantPartner {
        countryCode
        partyId
      }
      RoamingPartner {
        countryCode
        partyId
      }
    }
    total: Sessions_aggregate(where: { tenantPartnerId: { _is_null: false } }) {
      aggregate {
        count
      }
    }
  }
`

// CDRs received from CPOs: Cdrs.sessionId is the CPO's OCPI session id
// (= Sessions.ocpiSessionId), scoped by the same tenant/roaming partner.
const RECEIVED_SESSION_CDRS_QUERY = `
  query ReceivedSessionCdrs($sessionIds: [String!]!) {
    Cdrs(
      where: {
        fromTenantPartnerId: { _is_null: false }
        sessionId: { _in: $sessionIds }
      }
      order_by: { lastUpdated: desc }
    ) {
      sessionId
      fromTenantPartnerId
      roamingPartnerId
      credit
      currency
      totalCost
      totalEnergy
    }
  }
`

const SENT_SESSIONS_PAGE_QUERY = `
  query SentSessionsPage($limit: Int!, $offset: Int!) {
    rows: Transactions(
      where: { Authorization: { tenantPartnerId: { _is_null: false } } }
      order_by: [{ updatedAt: desc_nulls_last }, { id: desc }]
      limit: $limit
      offset: $offset
    ) {
      id
      transactionId
      Tenant {
        countryCode
        partyId
      }
      chargingState
      startTime
      endTime
      totalKwh
      totalCost
      updatedAt
      Tariff {
        currency
      }
      Authorization {
        idToken
        TenantPartner {
          countryCode
          partyId
        }
        RoamingPartner {
          countryCode
          partyId
        }
      }
    }
    total: Transactions_aggregate(
      where: { Authorization: { tenantPartnerId: { _is_null: false } } }
    ) {
      aggregate {
        count
      }
    }
  }
`

// CDRs we sent to eMSPs, linked by the Cdrs.transactionId FK only: CdrBroadcaster
// always sets it (insertSentCdr), and no _or keeps the lookup on the
// (transactionId, toTenantPartnerId) index.
const SENT_SESSION_CDRS_QUERY = `
  query SentSessionCdrs($transactionDbIds: [Int!]!) {
    Cdrs(
      where: {
        toTenantPartnerId: { _is_null: false }
        Transaction: { id: { _in: $transactionDbIds } }
      }
      order_by: { lastUpdated: desc }
    ) {
      sessionId
      credit
      currency
      totalCost
      totalEnergy
      Transaction {
        id
      }
    }
  }
`

interface Party {
  countryCode: string
  partyId: string
}

interface CdrSummary {
  sessionId: string | null
  credit: boolean | null
  currency: string
  totalCost: unknown
  totalEnergy: unknown
}

interface ReceivedSessionsPageResult {
  rows: Array<{
    id: number
    ocpiSessionId: string
    tenantPartnerId: number | null
    roamingPartnerId: number | null
    status: string | null
    startDateTime: string
    kwh: number | null
    totalCost: unknown
    currency: string
    lastUpdated: string
    cdrToken: { uid?: string } | null
    TenantPartner: Party | null
    RoamingPartner: Party | null
  }>
  total: AggregateCount
}

interface ReceivedSessionCdrsResult {
  Cdrs: Array<
    CdrSummary & {
      fromTenantPartnerId: number | null
      roamingPartnerId: number | null
    }
  >
}

interface SentSessionsPageResult {
  rows: Array<{
    id: number
    transactionId: string
    Tenant: { countryCode: string | null, partyId: string | null } | null
    chargingState: string | null
    startTime: string | null
    endTime: string | null
    totalKwh: unknown
    totalCost: unknown
    updatedAt: string | null
    Tariff: { currency: string } | null
    Authorization: {
      idToken: string | null
      TenantPartner: Party | null
      RoamingPartner: Party | null
    } | null
  }>
  total: AggregateCount
}

interface SentSessionCdrsResult {
  Cdrs: Array<CdrSummary & { Transaction: { id: number } | null }>
}

function partnerLabel (
  tenantPartner: Party | null | undefined,
  roamingPartner: Party | null | undefined,
): string {
  const label = (p: Party | null | undefined) =>
    p ? `${p.countryCode}/${p.partyId}` : '—'
  return roamingPartner
    ? `${label(roamingPartner)} (via ${label(tenantPartner)})`
    : label(tenantPartner)
}

// Same rule as SessionMapper.getTransactionStatus (00_Base/src/mapper/SessionMapper.ts)
function sentStatus (
  chargingState: string | null,
  endTime: string | null,
): string {
  if (chargingState === 'EVConnected') {
    return 'PENDING'
  }
  return endTime ? 'COMPLETED' : 'ACTIVE'
}

/** Once a CDR exists it is the source of truth for status, kWh and cost. */
function applyCdr (
  session: RecentSession,
  cdr: CdrSummary | undefined,
  cdrStatus: string,
): RecentSession {
  if (!cdr) {
    return session
  }
  return {
    ...session,
    status: cdrStatus,
    kwh: num(cdr.totalEnergy),
    totalCost: cdr.totalCost,
    currency: cdr.currency,
    hasCdr: true,
  }
}

function receivedKey (
  sessionId: string,
  tenantPartnerId: number | null,
  roamingPartnerId: number | null,
): string {
  return `${sessionId}|${tenantPartnerId ?? ''}|${roamingPartnerId ?? ''}`
}

/**
 * Home dashboard: one page of sessions received (Sessions pushed by CPOs),
 * most recently updated first, overridden by their CDR when one exists.
 */
export async function fetchReceivedSessionsPage (
  page: number,
  itemsPerPage: number,
): Promise<RecentSessionsPage> {
  const data = await graphqlRequest<ReceivedSessionsPageResult>(
    RECEIVED_SESSIONS_PAGE_QUERY,
    { limit: itemsPerPage, offset: (page - 1) * itemsPerPage },
  )

  const sessionIds = [...new Set(data.rows.map(row => row.ocpiSessionId))]
  const cdrs
    = sessionIds.length === 0
      ? []
      : (
          await graphqlRequest<ReceivedSessionCdrsResult>(
            RECEIVED_SESSION_CDRS_QUERY,
            { sessionIds },
          )
        ).Cdrs
  const cdrByKey = latestCdrByKey(cdrs, cdr =>
    cdr.sessionId == null
      ? null
      : receivedKey(cdr.sessionId, cdr.fromTenantPartnerId, cdr.roamingPartnerId),
  )

  return {
    total: data.total.aggregate?.count ?? 0,
    items: data.rows.map(row =>
      applyCdr(
        {
          id: row.id,
          sessionId: row.ocpiSessionId,
          partner: partnerLabel(row.TenantPartner, row.RoamingPartner),
          tokenId: row.cdrToken?.uid ?? null,
          status: row.status,
          startDateTime: iso(row.startDateTime),
          kwh: num(row.kwh),
          totalCost: row.totalCost,
          currency: row.currency,
          lastUpdated: iso(row.lastUpdated),
          hasCdr: false,
        },
        cdrByKey.get(
          receivedKey(row.ocpiSessionId, row.tenantPartnerId, row.roamingPartnerId),
        ),
        'CDRS_RECEIVED',
      ),
    ),
  }
}

/**
 * Home dashboard: one page of sessions sent (Transactions we map and push to
 * eMSPs), most recently updated first, overridden by their CDR when one exists.
 */
export async function fetchSentSessionsPage (
  page: number,
  itemsPerPage: number,
): Promise<RecentSessionsPage> {
  const data = await graphqlRequest<SentSessionsPageResult>(
    SENT_SESSIONS_PAGE_QUERY,
    { limit: itemsPerPage, offset: (page - 1) * itemsPerPage },
  )

  const cdrs
    = data.rows.length === 0
      ? []
      : (
          await graphqlRequest<SentSessionCdrsResult>(SENT_SESSION_CDRS_QUERY, {
            transactionDbIds: data.rows.map(row => row.id),
          })
        ).Cdrs
  const cdrByTransactionDbId = sentCdrByTransactionDbId(cdrs)

  return {
    total: data.total.aggregate?.count ?? 0,
    items: data.rows.map(row =>
      applyCdr(
        {
          id: row.id,
          // Null (shown as "—") when the tenant has no OCPI identity: the backend cannot
          // build a session id either, so nothing was sent to partners under any id.
          sessionId: ocpiSessionId(row.Tenant, row.id),
          partner: partnerLabel(
            row.Authorization?.TenantPartner,
            row.Authorization?.RoamingPartner,
          ),
          tokenId: row.Authorization?.idToken ?? null,
          status: sentStatus(row.chargingState, row.endTime),
          startDateTime: iso(row.startTime),
          kwh: num(row.totalKwh),
          totalCost: num(row.totalCost),
          currency: row.Tariff?.currency ?? null,
          lastUpdated: iso(row.updatedAt),
          hasCdr: false,
        },
        cdrByTransactionDbId.get(row.id),
        'CDRS_SENT',
      ),
    ),
  }
}
