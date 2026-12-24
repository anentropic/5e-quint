let T = ./_stat_block_types.dhall

in
{ challengeRating = 3
, id = "stat_block_phase_spider"
, kind = "statBlock"
, name = "Phase Spider"
, provenance =
  { kind = "srd-5.2.1", section = "monsters-A-Z.md:12879-12963" }
, statBlock =
  { abilityScores = { cha = 6, con = 12, dex = 16, int = 6, str = 15, wis = 10 }
  , ac.value = { kind = "literal", value = 14 }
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
            T.meleeAttack
              { name = "Bite"
              , attackAbility = "dex"
              , attackBonus = +5
              , reachFeet = 5
              , onHit =
                { first =
                    T.damage
                          { damageType = "piercing"
                          , dice = 1
                          , dieSize = 10
                          , flat = Some +3
                          , static = 8
                          }
                , rest =
                  [ T.damage
                          { damageType = "poison"
                          , dice = 2
                          , dieSize = 8
                          , flat = None Integer
                          , static = 9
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
  , alignment = "unaligned"
  , bonusActions =
    [ { description =
          "The spider teleports from the Material Plane to the Ethereal Plane or vice versa."
      , kind = "textOnly"
      , name = "Ethereal Jaunt"
      , procedureOrdinal = 1
      , reason = "unsupported_action_shape"
      , resourceRefs.kind = "none"
      }
    ]
  , communication.kind = "none"
  , creatureType = "monstrosity"
  , hp = { kind = "literal", value = 45 }
  , initiative = { modifier = 3, score = 13 }
  , passivePerception = 10
  , savingThrowModifiers =
    [ { ability = "cha", modifier = -2 }
    , { ability = "con", modifier = +1 }
    , { ability = "dex", modifier = +3 }
    , { ability = "int", modifier = -2 }
    , { ability = "str", modifier = +2 }
    , { ability = "wis", modifier = +0 }
    ]
  , senses = [ { kind = "darkvision", rangeFeet = 60 } ]
  , size = "large"
  , skillModifiers = [ { modifier = 7, skill = "stealth" } ]
  , speeds =
    [ { feet = { kind = "literal", value = 30 }, kind = "walk" }
    , { feet = { kind = "literal", value = 30 }, kind = "climb" }
    ]
  , traits =
    [ { description =
          "The spider can see 60 feet into the Ethereal Plane while on the Material Plane and vice versa."
      , name = "Ethereal Sight"
      }
    , { description =
          "The spider can climb difficult surfaces, including along ceilings, without needing to make an ability check."
      , name = "Spider Climb"
      }
    , { description =
          "The spider ignores movement restrictions caused by webs, and the spider knows the location of any other creature in contact with the same web."
      , name = "Web Walker"
      }
    ]
  }
}
