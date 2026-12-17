Feature: Publishing states
  Every item says where it stands: one glyph per state, and a project rolls up its parts.

  Scenario Outline: an item shows one state
    Given <item>
    Then its glyph is <state>

    Examples:
      | item                                                | state           |
      | a bundled module                                    | BUILT-IN        |
      | a module the agent wrote                            | DRAFT           |
      | it, published, then patched                         | MODIFIED        |
      | a sample on 1 of 2 servers                          | PARTIAL         |
      | a module loaded by address                          | FROM OTHERS     |
      | a sample on every relay and server                  | PUBLISHED       |
      | a sample on 1 of 2 servers whose failure I ignored  | PUBLISHED       |
      | a preset no relay accepted                          | FAILED          |
      | a sample that reached no server                     | FAILED          |
      | a preset waiting in the queue                       | QUEUED          |
      | a preset waiting for my signer                      | NEEDS SIGNATURE |
      | a preset being sent                                 | SENDING         |
      | a bundled module someone published a preset for     | BUILT-IN        |

  Scenario: a song rolls up its parts
    Given a published song whose preset changed
    Then the song shows MODIFIED and "1 TO PUBLISH"

  Scenario: a new song counts itself
    Given a draft song with 2 draft parts and 1 built-in module
    Then the song shows DRAFT and "3 TO PUBLISH"

  Scenario: a failed song stays failed whatever its parts say
    Given a failed song whose preset changed
    Then the song shows FAILED and "1 TO PUBLISH"

  Scenario: a published project shows its state in the projects list and its parts where they are used
    Given a studio project with a module written here, a sample and a preset
    Then the projects list shows it DRAFT
    When I publish the project
    Then the projects list shows it PUBLISHED
    And the module shows PUBLISHED wherever it is used

  Scenario: a published module that is patched shows MODIFIED, not DRAFT
    Given a studio project with a module written here, a sample and a preset
    When I publish the project
    And I patch the module
    Then the module shows MODIFIED wherever it is used
    And publishing it again replaces the same address
