Feature: Publish queue
  Publishing runs in the background, waits for the signer without blocking the studio, and survives a reload.

  Scenario: signing waits in the background
    Given my signer is on my phone
    When I publish and choose LATER
    Then the queue shows NEEDS SIGNATURE
    And playback never pauses

  Scenario: approving later continues the same job
    Given my signer is on my phone
    When I publish and choose LATER
    And I choose SIGN from the queue
    Then the preset is PUBLISHED

  Scenario: cancelling from the signer prompt
    Given my signer is on my phone
    When I publish and choose CANCEL
    Then the job is CANCELLED and nothing was sent

  Scenario: the queue survives a reload
    Given 3 signed events are not yet sent
    When the studio reloads
    Then they are sent without asking again
    And unsigned ones wait for my approval
