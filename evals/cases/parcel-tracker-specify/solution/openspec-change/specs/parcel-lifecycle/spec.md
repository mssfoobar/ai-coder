## Purpose

The statuses a parcel moves through from depot to door, and which may follow which.

## ADDED Requirements

### Requirement: A parcel at the depot can be cancelled

The service SHALL accept a `cancelled` event for a parcel whose status is
`at-depot`, and SHALL refuse it for a parcel in any other status.

#### Scenario: Cancel at the depot

- **WHEN** a parcel at the depot receives `{"type": "cancelled"}`
- **THEN** the service answers 200 and the parcel's status is `cancelled`

#### Scenario: Cancel elsewhere

- **WHEN** a registered or out-for-delivery parcel receives `{"type": "cancelled"}`
- **THEN** the service answers 400

### Requirement: A cancelled parcel goes nowhere

The service SHALL refuse every event for a parcel whose status is `cancelled`.

#### Scenario: Move a cancelled parcel

- **WHEN** a cancelled parcel receives `{"type": "at-depot"}`
- **THEN** the service answers 400
