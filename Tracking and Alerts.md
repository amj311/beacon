# Tracking and Alerts





## Alerting

Alerts are configured as places flagged for specific devices. When a device enters or leaves the place a notification will be sent.

The most recent alert state is saved for each device to aid in determining the next alert. For example, in order to alert that someone left a location, it will be helpful to know that we most recently determined they were in that location. Otherwise it may get too complex to look through the history again. Without having determined they were there, it can't be said that they are leaving just because their location is outside of it or near it.

### Determining Place

Entering a place is determined by these criteria:

- The device is not already marked as being in the place.
- At least three of the 5 most recent updates overlap with the place. (Look into the average of them and/or their overlap with each other).


Leaving a place is determined by these criteria:

- The device is currently marked as being in the place. (Don't bother comparing location to any other places).
- Two consecutive most-recent updates DO NOT overlap with the place, AND their average does not fall within the place. The average rules out noise on either side of the place.

When place is determined (entered or left) the stored status is updated and a notification is sent.

## Routes

An alert may be configured with a route to another place, such as from home to work. When thus configured, an alert leaving the place followed by two or more locations following the indicated route will determine that the device is following that route on its way to the second place. The status will be stored and represented in the UI, and progress updates or deviations may be sent as notifications.

## Notifying alerts

Currently alerts are saved only on the watching devices, so the frequency of the alert depends on fetching and analyzing new locations. To decrease latency we may try having the publishing device store and evaluate the alert and push a notification as soon as it updates its own location. The burden stays with the device that is already publishing, rather than requiring the watching device to also be constantly working. It also means the watching device does not need to waste energy watching when no updates are coming though.

