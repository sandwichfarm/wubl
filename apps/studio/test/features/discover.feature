Feature: Discover
  DISCOVER finds modules, presets, songs and samples from the people you follow, their follows, or the wubl
  relay set. It reads each person's own write relays, so nothing depends on one big relay. Discovery only
  finds; loading still verifies signatures and file hashes.

  Scenario: follows come from their own relays
    Given I follow alice and bob
    And alice writes only to relay A, bob only to relay B
    When I open DISCOVER on FOLLOWS
    Then I see modules from alice and bob
    And relay A was asked only about alice

  Scenario: global needs no account
    Given I am not signed in
    Then FOLLOWS asks me to sign in or paste an npub
    And GLOBAL lists items from the wubl relay set

  Scenario: people you trust rank first
    Given I follow alice and bob
    And alice and bob both follow carol, bob follows dan
    And alice, carol, dan and a stranger each published a module
    When I open DISCOVER on GLOBAL
    Then the modules are ranked alice, carol, dan, stranger
    And their trust reads "FOLLOWED", "2 FOLLOW THEM", "1 FOLLOWS THEM", "UNKNOWN"

  Scenario: a deleted item leaves the list
    Given I follow alice and bob
    And alice writes only to relay A, bob only to relay B
    When I open DISCOVER on FOLLOWS
    And alice deletes her module
    Then I see only bob's module
