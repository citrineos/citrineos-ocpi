// SPDX-FileCopyrightText: 2025 Contributors to the CitrineOS Project
//
// SPDX-License-Identifier: Apache-2.0

import { z } from 'zod';
import type { Locations_Bool_Exp } from '../../graphql/operations.js';

import { GeoLocationSchema } from '../GeoLocation.js';
import { AdditionalGeoLocationSchema } from '../AdditionalGeoLocation.js';
import { ParkingType } from '../ParkingType.js';
import { EvseDTOSchema } from './EvseDTO.js';
import { PublishTokenTypeSchema } from '../PublishTokenType.js';
import { BusinessDetailsSchema } from '../BusinessDetails.js';
import { Facilities } from '../Facilities.js';
import { HoursSchema } from '../Hours.js';
import { EnergyMixSchema } from '../EnergyMix.js';
import { OcpiResponseSchema } from '../OcpiResponse.js';
import { PaginatedResponseSchema } from '../PaginatedResponse.js';
import { ImageDTOSchema } from './ImageDTO.js';

// The id partners see for one of our Locations; one created before patterm filled ocpiId (TECH-2909) keeps its row id.
export const OWN_LOCATION_OCPI_ID = (location: {
  id?: number | null;
  ocpiId?: string | null;
}): string => {
  if (location.ocpiId) return location.ocpiId;
  if (location.id == null) {
    throw new Error('Own location has neither an ocpiId nor an id');
  }
  return String(location.id);
};

// Matches the Location a partner names by the id OWN_LOCATION_OCPI_ID published.
export const OWN_LOCATION_ID_FILTER = (
  locationId: string,
): Locations_Bool_Exp => {
  const byOcpiId: Locations_Bool_Exp = { ocpiId: { _eq: locationId } };
  if (!/^\d{1,9}$/.test(locationId)) return byOcpiId;
  return {
    _or: [
      byOcpiId,
      { ocpiId: { _is_null: true }, id: { _eq: Number(locationId) } },
    ],
  };
};

export const LocationDTOSchema = z.object({
  country_code: z.string().min(2).max(2),
  party_id: z.string().max(3),
  id: z.string().max(36),
  publish: z.boolean(),
  publish_allowed_to: z.array(PublishTokenTypeSchema).nullable().optional(),
  name: z.string().max(255).nullable().optional(),
  address: z.string().max(45),
  city: z.string().max(45),
  postal_code: z.string().max(10).nullable().optional(),
  state: z.string().max(20).nullable().optional(),
  country: z.string().min(3).max(3),
  coordinates: GeoLocationSchema,
  related_locations: z.array(AdditionalGeoLocationSchema).nullable().optional(),
  parking_type: z.nativeEnum(ParkingType).nullable().optional(),
  evses: z.array(EvseDTOSchema).nullable().optional(),
  directions: z
    .array(z.object({ language: z.string(), text: z.string() }))
    .nullable()
    .optional(),
  operator: BusinessDetailsSchema.nullable().optional(),
  suboperator: BusinessDetailsSchema.nullable().optional(),
  owner: BusinessDetailsSchema.nullable().optional(),
  facilities: z.array(z.nativeEnum(Facilities)).nullable().optional(),
  time_zone: z.string().max(255),
  opening_times: HoursSchema.nullable().optional(),
  charging_when_closed: z.boolean().nullable().optional(),
  images: z.array(ImageDTOSchema).nullable().optional(),
  energy_mix: EnergyMixSchema.nullable().optional(),
  last_updated: z.coerce.date(),
});

export const LocationResponseSchema = OcpiResponseSchema(LocationDTOSchema);
export const LocationResponseSchemaName = 'LocationResponseSchema';

export const PaginatedLocationResponseSchema =
  PaginatedResponseSchema(LocationDTOSchema);
export const PaginatedLocationResponseSchemaName =
  'PaginatedLocationResponseSchema';

export type LocationDTO = z.infer<typeof LocationDTOSchema>;
export type LocationResponse = z.infer<typeof LocationResponseSchema>;
export type PaginatedLocationResponse = z.infer<
  typeof PaginatedLocationResponseSchema
>;

export const LocationDTOSchemaName = 'LocationDTOSchema';

/** Partial Location for OCPI Receiver PATCH (all fields optional). */
export const LocationPatchSchema = LocationDTOSchema.partial();
export const LocationPatchSchemaName = 'LocationPatchSchema';

export type LocationEvseDTO = z.infer<typeof EvseDTOSchema>;
