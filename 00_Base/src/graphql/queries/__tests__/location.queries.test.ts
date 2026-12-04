// SPDX-FileCopyrightText: 2025 Contributors to the CitrineOS Project
//
// SPDX-License-Identifier: Apache-2.0

import {
  Kind,
  parse,
  print,
  visit,
  type ArgumentNode,
  type FieldNode,
} from 'graphql';
import {
  GET_CONNECTOR_BY_ID_QUERY,
  GET_EVSE_BY_ID_QUERY,
} from '../location.queries.js';

// The `where` filter of every field with this name, printed (e.g. "{evseTypeId: {_eq: $evseId}}")
function whereFilters(query: string, fieldName: string): string[] {
  const filters: string[] = [];
  visit(parse(query), {
    Field(node: FieldNode) {
      if (node.name.value !== fieldName) return;
      const where = node.arguments?.find(
        (arg: ArgumentNode) =>
          arg.name.value === 'where' && arg.value.kind === Kind.OBJECT,
      );
      if (where) filters.push(print(where.value));
    },
  });
  return filters;
}

// Our uid is {stationId}::{evseTypeId} and Connector.id is the Connectors row id
// (LocationMapper): the by-id lookups must filter on those columns.
describe('location by-id queries', () => {
  it('GetEvseById looks the EVSE up by evseTypeId', () => {
    expect(whereFilters(GET_EVSE_BY_ID_QUERY, 'Evses')).toEqual([
      '{evseTypeId: {_eq: $evseId}}',
    ]);
  });

  it('GetConnectorById looks the EVSE up by evseTypeId and the connector by its row id', () => {
    expect(whereFilters(GET_CONNECTOR_BY_ID_QUERY, 'Evses')).toEqual([
      '{evseTypeId: {_eq: $evseId}}',
    ]);
    expect(whereFilters(GET_CONNECTOR_BY_ID_QUERY, 'Connectors')).toEqual([
      '{id: {_eq: $connectorId}}',
    ]);
  });
});
