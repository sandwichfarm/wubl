Feature: Pacing
  Relays and Blossom servers are never flooded; a rate limit slows that one target down.

  Scenario: a rate-limited relay slows down
    Given a relay that rate-limits after 4 events
    When I publish a song with 30 parts
    Then at most 4 events are in flight to it
    And after "rate-limited:" it waits and retries
    And every part ends OK on that relay

  Scenario: a relay that keeps rate-limiting gives up after 3 retries
    Given a relay that always rate-limits
    When I publish a preset
    Then it retried after 2, 4 and 8 seconds
    And the preset is FAILED

  Scenario: a file a server has is not sent again
    Given server S already has the sample
    When I publish the sample
    Then no bytes are uploaded to S
    And the sample is PUBLISHED

  Scenario: uploads are limited per server
    Given a song using 6 new samples
    When I publish the song
    Then at most 2 uploads were in flight to each server
