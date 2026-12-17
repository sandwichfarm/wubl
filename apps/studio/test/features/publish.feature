Feature: Publish a song
  Parts go out before the song, one approval signs everything, and one refusing relay is not a failure.

  Scenario: parts go before the song
    Given a song using a new sample and a new preset
    When I publish the song
    Then the sample file is uploaded first
    And the song event is sent after both part events
    And the song is PUBLISHED

  Scenario: one approval for the whole song
    Given a song using a new sample and a new preset
    When I publish the song
    Then I approved once for 3 events and 1 upload permit
    And no other signer prompt appeared

  Scenario: one relay refusing is not a failure
    Given relay C answers "blocked: pow of 20 required"
    When I publish a preset
    Then the preset is PARTIAL, not FAILED
    And IGNORE makes it PUBLISHED with C noted

  Scenario: the song waits for its parts
    Given a song using a new sample and a new preset
    And every relay is down
    When I publish the song
    Then the song event is never sent
    And the preset is FAILED
    When the relays come back and I press RETRY
    Then the song is PUBLISHED
    And nothing was signed again

  Scenario: an unchanged song has nothing to publish
    Given a song using a new sample and a new preset
    When I publish the song
    And I publish the song
    Then the second publish has nothing to send

  Scenario: a studio song names the parts it uses
    Given a studio project with a module written here, a sample and a preset
    When I publish the project
    Then the song event links the module and the sample, not the preset
    And each file is uploaded once per server
    And the song is PUBLISHED
