// SPDX-FileCopyrightText: 2026 Contributors to the CitrineOS Project
//
// SPDX-License-Identifier: Apache-2.0

export type OcpiRole = 'CPO' | 'EMSP' | 'HUB' | 'NSP' | 'OTHER' | string

export type PartnersView = 'emsp' | 'cpo'

export interface PartnerOverview {
  id: number
  countryCode: string
  partyId: string
  role: OcpiRole
  name: string
  website?: string
  locationCount: number
  tariffCount: number
  cdrCount: number
  tokenCount: number
  sessionCount: number
  sessionsSentCount: number
  cdrsSentCount: number
}

export interface PartnerRoleCounts {
  total: number
  cpo: number
  emsp: number
  hub: number
  other: number
}

export interface OcpiSessionSent {
  id: number
  ocpiSessionId: string
  status: string | null
  startDateTime: string | null
  endDateTime: string | null
  kwh: number | null
  totalCost: unknown
  lastUpdated: string | null
  countryCode: string
  partyId: string
  /** Final OCPI Session JSON (wire format) */
  ocpiJson: Record<string, unknown>
}

export interface OcpiCdrSent {
  id: number
  ocpiCdrId: string
  sessionId: string | null
  startDateTime: string | null
  endDateTime: string | null
  totalEnergy: number | null
  totalCost: unknown
  lastUpdated: string | null
  countryCode: string
  partyId: string
  /** Final OCPI CDR JSON (wire format) */
  ocpiJson: Record<string, unknown>
}

export interface CpoPartnerDetail {
  partner: PartnerOverview
  sessionsSent: OcpiSessionSent[]
  cdrsSent: OcpiCdrSent[]
}

export type LocationOwnership = 'own' | 'partner'

export interface OcpiLocationReceived {
  id: number
  ocpiId: string
  name: string | null
  address: string
  city: string
  country: string
  evseCount: number
  latitude: number | null
  longitude: number | null
  lastUpdated: string | null
  /** Only populated by fetchAllLocationsForMap; absent elsewhere. */
  ownership?: LocationOwnership
}

/** OCPI PriceComponent as stored in TariffElements.priceComponents (wire format). */
export interface TariffPriceComponent {
  type: string
  price: number | null
  vat: number | null
  stepSize: number | null
}

/** One TariffElements row: its price components + optional OCPI restrictions. */
export interface TariffElementView {
  priceComponents: TariffPriceComponent[]
  restrictions: Record<string, unknown> | null
}

/** One of our tariffs as applied to a location's connectors (ConnectorTariffs). */
export interface LocationTariff {
  /** Tariffs.id — null if the ConnectorTariff row has no matching Tariff */
  id: number | null
  /** OCPI tariff id as published in the connector's tariff_ids */
  ocpiTariffId: string
  currency: string | null
  taxRate: number | null
  startDateTime: string | null
  endDateTime: string | null
  /** How many of the location's connectors carry this tariff */
  connectorCount: number
  /** Price content of the tariff (TariffElements) */
  elements: TariffElementView[]
  /**
   * Connectors on which selectApplicableTariff would pick this tariff right
   * now (first ConnectorTariff whose validity window contains "now").
   */
  appliesNowOn: number
}

export interface OurLocation extends OcpiLocationReceived {
  tariffs: LocationTariff[]
  /** All connectors at the location, to show partial tariff coverage */
  connectorCount: number
}

export interface OcpiSessionReceived {
  id: number
  ocpiSessionId: string
  status: string | null
  startDateTime: string | null
  endDateTime: string | null
  kwh: number | null
  totalCost: unknown
  currency: string
  lastUpdated: string | null
}

export interface OcpiCdrReceived {
  id: number
  ocpiCdrId: string
  sessionId: string | null
  startDateTime: string | null
  endDateTime: string | null
  totalEnergy: number | null
  totalCost: unknown
  currency: string
  lastUpdated: string | null
}

/** Tariff received from a CPO — same shape for peer-to-peer and hub-relayed partners. */
export type OcpiTariffReceived = RoamingTariffSummary

export interface EmspPartnerDetail {
  partner: PartnerOverview
  locations: OcpiLocationReceived[]
  tariffs: OcpiTariffReceived[]
  sessions: OcpiSessionReceived[]
  cdrs: OcpiCdrReceived[]
  totalKwh: number
}

export interface CurrencyAmount {
  currency: string
  amount: number
}

export interface CdrFinancials {
  /** CDRs we sent (Cdrs.toTenantPartnerId) — money the eMSP owes us. */
  earned: CurrencyAmount[]
  /** CDRs we received (Cdrs.fromTenantPartnerId) — money we owe the CPO. */
  owed: CurrencyAmount[]
}

export interface HubOverview {
  id: number
  countryCode: string
  partyId: string
  name: string
}

export interface RoamingPartnerIdentity {
  id: number
  countryCode: string
  partyId: string
  name: string | null
}

/** A roaming CPO relayed through a hub — the eMSP (received) side. */
export interface RoamingCpoSummary {
  roamingPartnerId: number
  countryCode: string
  partyId: string
  name: string | null
  locationCount: number
  tariffCount: number
  cdrCount: number
  totalEnergyKwh: number
  totalCost: CurrencyAmount[]
}

/** A roaming eMSP relayed through a hub — the CPO (sent) side. */
export interface RoamingEmspSummary {
  roamingPartnerId: number
  countryCode: string
  partyId: string
  name: string | null
  tokenCount: number
  sessionCount: number
  cdrCount: number
  totalEnergyKwh: number
  totalCost: CurrencyAmount[]
}

export interface HubEmspView {
  hub: HubOverview
  roamingCpos: RoamingCpoSummary[]
}

export interface HubCpoView {
  hub: HubOverview
  roamingEmsps: RoamingEmspSummary[]
}

export interface RoamingTariffSummary {
  id: number
  ocpiTariffId: string | null
  currency: string
  taxRate: number | null
  startDateTime: string | null
  endDateTime: string | null
}

export interface RoamingCpoDetail {
  partner: RoamingPartnerIdentity
  locations: OcpiLocationReceived[]
  tariffs: RoamingTariffSummary[]
  sessions: OcpiSessionReceived[]
  cdrs: OcpiCdrReceived[]
  totalKwh: number
}

export interface RoamingTokenReceived {
  id: number
  idToken: string
  idTokenType: string | null
  status: string
  ocpiAuthMethod: string | null
  createdAt: string | null
  updatedAt: string | null
}

export interface RoamingEmspDetail {
  partner: RoamingPartnerIdentity
  tokenCount: number
  sessionCount: number
  /** Tokens this roaming eMSP has registered with us (Authorizations.roamingPartnerId) — received data. */
  tokens: RoamingTokenReceived[]
  /**
   * Live OCPI sender GET, mapped via SessionMapper against the hub's client
   * credentials then filtered to this roaming partner's country_code/party_id
   * — there's no separate OCPI connection per roaming partner to query.
   * Sessions/CDRs here are sent data.
   */
  sessionsSent: OcpiSessionSent[]
  cdrsSent: OcpiCdrSent[]
}

/** One CDR row for the hub-level, date-ranged CDR export (Excel). */
export interface HubCdrExportRow {
  countryCode: string
  partyId: string
  ocpiCdrId: string
  sessionId: string | null
  startDateTime: string | null
  endDateTime: string | null
  totalEnergy: number | null
  totalCost: unknown
  currency: string
}

/** One roaming partner's CDRs for the hub-level export — a Totals row plus its own detail sheet. */
export interface HubCdrExportGroup {
  countryCode: string
  partyId: string
  cdrCount: number
  totalEnergyKwh: number
  totalCost: CurrencyAmount[]
  cdrs: HubCdrExportRow[]
}

export interface RecentSession {
  id: number
  /** OCPI Session.id as partners know it; null when it cannot be built */
  sessionId: string | null
  /** country/party of the partner; "X (via HUB)" when relayed through a hub */
  partner: string
  /** token uid used for the session (cdrToken.uid received / Authorization.idToken sent) */
  tokenId: string | null
  /** CDRS_RECEIVED / CDRS_SENT once a CDR exists, otherwise the session status */
  status: string | null
  startDateTime: string | null
  /** CDR totalEnergy when a CDR exists, otherwise the session kWh */
  kwh: number | null
  /** CDR totalCost when a CDR exists, otherwise the session totalCost */
  totalCost: unknown
  currency: string | null
  lastUpdated: string | null
  /** true when status/kwh/totalCost/currency come from the session's CDR */
  hasCdr: boolean
}

export interface RecentSessionsPage {
  items: RecentSession[]
  /** total number of sessions across all pages */
  total: number
}
