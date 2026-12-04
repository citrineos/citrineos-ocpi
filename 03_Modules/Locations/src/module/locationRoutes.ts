// SPDX-FileCopyrightText: 2025 Contributors to the CitrineOS Project
//
// SPDX-License-Identifier: Apache-2.0

/**
 * Receiver routes: {country_code}/{party_id}/{location_id}[/{evse_uid}][/{connector_id}].
 *
 * The Sender and Receiver interfaces share one controller (/:role(cpo|emsp)/...), and the
 * Receiver routes are registered first. Without a pattern, GET RCV also matched the Sender
 * connector route /{location_id}/{evse_uid}/{connector_id} (same segment count): the
 * connector id was read as a location id. country_code is CiString(2) and party_id
 * CiString(3) (OCPI 2.2.1 §8.2.2), and the uid of our own EVSEs is {stationId}::{evseTypeId}
 * (ocpiUid is only set on EVSEs received from partners), so a Sender path no longer matches
 * a Receiver route.
 */
const COUNTRY_CODE = ':country_code([A-Za-z]{2})';
const PARTY_ID = ':party_id([A-Za-z0-9]{1,3})';

export const LOCATION_RECEIVER_ROUTE = `/${COUNTRY_CODE}/${PARTY_ID}/:location_id`;
export const EVSE_RECEIVER_ROUTE = `${LOCATION_RECEIVER_ROUTE}/:evse_uid`;
export const CONNECTOR_RECEIVER_ROUTE = `${EVSE_RECEIVER_ROUTE}/:connector_id`;
