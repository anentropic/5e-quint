let T = ./_stat_block_types.dhall

in  { challengeRating = 5
, id = "stat_block_roper"
, kind = "statBlock"
, name = "Roper"
, provenance =
  { kind = "srd-5.2.1", section = "monsters-A-Z.md:14318-14397" }
, statBlock =
  { abilityScores = { cha = 6, con = 17, dex = 8, int = 7, str = 18, wis = 16 }
  , ac.value = { kind = "literal", value = 20 }
  , actions =
    [ T.textOnly { procedureOrdinal = 1, name = "Multiattack", description = "The roper makes two Tentacle attacks, uses Reel, and makes two Bite attacks.", reason = "unsupported_action_shape" }
    , T.executable { procedureOrdinal = 2, procedure = T.meleeAttack { name = "Bite", attackAbility = "str", attackBonus = +7, reachFeet = 5, onHit = { first = T.damage { damageType = "piercing", dice = 3, dieSize = 8, flat = Some +4, static = 17 }, rest = [] : List T.Effect } } }
    , T.executable { procedureOrdinal = 3, procedure = T.meleeAttack { name = "Tentacle", attackAbility = "str", attackBonus = +7, reachFeet = 60, onHit = { first = T.grappleTarget (T.defaultGrappleTarget // { escapeDc = 14, maxCreatureSize = None Text, creatureLimit = 6, conditionWhileGrappled = Some "poisoned", destructiblePart = T.destructiblePart { armorClass = 20, hitPoints = 10, damageImmunities = { first = "poison", rest = [ "psychic" ] } } }), rest = [] : List T.Effect } } }
    , T.textOnly { procedureOrdinal = 4, name = "Reel", description = "The roper pulls each creature Grappled by it up to 30 feet straight toward it.", reason = "unsupported_action_shape" }
    ]
  , alignment = { morality = "evil", order = "neutral" }
  , communication.kind = "none"
  , creatureType = "aberration"
  , hp = { kind = "literal", value = 93 }
  , initiative = { modifier = 5, score = 15 }
  , passivePerception = 16
  , savingThrowModifiers =
    [ { ability = "cha", modifier = -2 }
    , { ability = "con", modifier = +3 }
    , { ability = "dex", modifier = -1 }
    , { ability = "int", modifier = -2 }
    , { ability = "str", modifier = +4 }
    , { ability = "wis", modifier = +3 }
    ]
  , senses = [ { kind = "darkvision", rangeFeet = 60 } ]
  , size = "large"
  , skillModifiers =
    [ { modifier = 6, skill = "perception" }
    , { modifier = 5, skill = "stealth" }
    ]
  , speeds =
    [ { feet = { kind = "literal", value = 10 }, kind = "walk" }
    , { feet = { kind = "literal", value = 20 }, kind = "climb" }
    ]
  , traits =
    [ { description =
          "The roper can climb difficult surfaces, including along ceilings, without needing to make an ability check."
      , name = "Spider Climb"
      }
    ]
  }
}
