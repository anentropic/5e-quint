let T = ./_stat_block_types.dhall

in
{ challengeRating = 3
, id = "stat_block_vampire_familiar"
, kind = "statBlock"
, name = "Vampire Familiar"
, provenance =
  { kind = "srd-5.2.1", section = "monsters-A-Z.md:17446-17529" }
, statBlock =
  { abilityScores =
    { cha = 14, con = 15, dex = 16, int = 10, str = 17, wis = 10 }
  , ac.value = { kind = "literal", value = 15 }
  , actions =
    [ T.executable
        { procedureOrdinal = 1
        , procedure =
            T.multiattack
              { name = "Multiattack"
              , dispatches =
                { first =
                  { procedureOrdinal = 2
                  , count = { kind = "literal", value = +2 }
                  }
                , rest = [] : List T.Dispatch
                }
              }
        }
    , T.executable
        { procedureOrdinal = 2
        , procedure =
            T.meleeOrRangedAttack
              { name = "Umbral Dagger"
              , attackAbility = "str"
              , attackBonus = +5
              , reachFeet = 5
              , rangeFeet = { normal = 20, long = 60 }
              , thrownWeapon = None T.ThrownWeapon
              , onHit =
                { first =
                    T.damage
                          { damageType = "piercing"
                          , dice = 1
                          , dieSize = 4
                          , flat = Some +3
                          , static = 5
                          }
                , rest =
                  [ T.damage
                          { damageType = "necrotic"
                          , dice = 3
                          , dieSize = 4
                          , flat = None Integer
                          , static = 7
                          }
                  , T.stableAtZeroHitPoints
                          { condition = "poisoned"
                          , duration = { unit = "hour", amount = 1 }
                          , whileAffectedCondition = "paralyzed"
                          }
                  ]
                }
              }
        }
    ]
  , alignment = { morality = "evil", order = "neutral" }
  , bonusActions =
    [ { description = "The familiar takes the Dash or Disengage action."
      , kind = "textOnly"
      , name = "Deathless Agility"
      , procedureOrdinal = 1
      , reason = "unsupported_action_shape"
      , resourceRefs.kind = "none"
      }
    ]
  , communication =
    { kind = "spoken_and_understood"
    , languages =
      { additionalLanguages = 1
      , kind = "named_plus_other_languages"
      , languages = [ "Common" ]
      }
    }
  , creatureType = "humanoid"
  , gear = [ { item = "Dagger", quantity = 10 } ]
  , hp = { kind = "literal", value = 65 }
  , immunities =
    { qualifiedConditions =
      [ { condition = "charmed", qualifier = "except from its vampire master" } ]
    }
  , initiative = { modifier = 5, score = 15 }
  , passivePerception = 14
  , resistances = { damageTypes = [ "necrotic" ], kind = "fixed" }
  , savingThrowModifiers =
    [ { ability = "str", modifier = +3 }
    , { ability = "dex", modifier = +5 }
    , { ability = "con", modifier = +2 }
    , { ability = "int", modifier = +0 }
    , { ability = "wis", modifier = +2 }
    , { ability = "cha", modifier = +2 }
    ]
  , senses = [ { kind = "darkvision", rangeFeet = 60 } ]
  , size = { kind = "alternatives", options = [ "medium", "small" ] }
  , skillModifiers =
    [ { modifier = 4, skill = "perception" }
    , { modifier = 4, skill = "persuasion" }
    , { modifier = 7, skill = "stealth" }
    ]
  , speeds =
    [ { feet = { kind = "literal", value = 30 }, kind = "walk" }
    , { feet = { kind = "literal", value = 30 }, kind = "climb" }
    ]
  , traits =
    [ { description =
          "While the familiar and its vampire master are on the same plane of existence, the vampire can communicate with the familiar telepathically, and the vampire can perceive through the familiar's senses."
      , name = "Vampiric Connection"
      }
    ]
  }
}
