// Synthetic night for the content checker's tests: one of each construct, no findings.
// Lines are placeholders in brackets.
CONST limit_a = 2

=== note_a ===
# kind:vidal_note
npc_c: [A note for the night.]
-> END

=== note_b ===
# kind:vidal_note
npc_c: [Another note.] {sig}
-> END

=== talk_a ===
# kind:talk
npc_a: [A talk line.] #expr:amused
npc_a: [beat] [After a pause.]
-> END

// The tag-only #wait:serve line before the divert is the header-tag case:
// frag_a opens with its own header tags.
=== beat_a ===
# kind:beat
# once
npc_a: [An opening line, {name}.] #expr:warm #ch:s1
npc_b: [A reply.] [beat] [More.] #tell:tell_b@more #guarded #expr:warm
npc_a: [beat] #act:act_a
#wait:hold:object_a
#wait:dwell:8
{ test("flag.flag_out_b"):
    npc_a: [The branch line.] #pause:0.5 #voice:cue_a
    #wait:serve
    -> frag_a
- else:
    npc_b: [The other branch.] #sfx:cue_b #music:cue_c
}
-> END

// Anchor lines: true, hedged, embellished, planted, and Spanish with its gloss.
=== frag_a ===
# kind:fragment
# once
npc_b: [Line about] [[who:Person B|who_b]], [on] [[when:Day A|when_a]]. #truth:true #thread:thread_a #tell:look_away
npc_b: [[who:Person B|who_b]] [is the] [[role:Role A|role_a]]. #truth:true #thread:thread_a
npc_a: [A line with a hedge] [[neg:not]] [[who:A]]. #truth:true #thread:thread_a
npc_b: [[howmuch:a thousand|howmuch_a]] [and] [[!who:Person C|who_c]]. #truth:embellished #thread:thread_a
npc_a: [[what:Thing A|what_a]] [[where:Place B|where_b]] [[when:Date C|when_c]]. #truth:planted #thread:thread_b
npc_b: [[who:El b|who_b]] [[neg:no]]. [Una línea.] #lang:es #gloss:[[neg:Not]] [[who:Person B|who_b]]. [A line.] #truth:true #thread:thread_a
npc_a: [Hola.] #lang:es #gloss:[Hello.]
-> exchange_a

// The choice-tag case: every option's tags sit inside the brackets, where ink gives them
// to the option and keeps them out of its text.
=== exchange_a ===
# kind:exchange
generic_a: [beat] #tell:sniff #order:order_a
#wait:serve
generic_a: [An offer, {m:sir|f:madam}.] #spoken:deal_a
* [Option flat. #stance:flat]
    generic_a: [Flat reply.]
* {test("skill.mouth >= 2")} [Option laugh. #stance:laugh #hint:a hint]
    #event:ev_a
    generic_a: [Laugh reply.]
* [Option ask. #stance:ask #lever:lever_a]
    generic_a: [Ask reply.] #set:flag_out_b
    * * [Nested option. #stance:warm]
        generic_a: [Nested reply.]
    * * [... #stance:silence]
        generic_a: [beat]
    - - generic_a: [After the nested point.]
* [... #stance:silence #act:act_you]
    #event:ev_c
    #house:house_a
    generic_a: [Silence reply.] #clear:flag_out_b #crumb:crumb_a #echo:echo_a #label:label_a #seen:seen_a #intervene:int_a
- -> END

=== beat_b ===
# kind:beat
npc_d: [A conditional beat.] #wait:build:recipe_a
-> END
= fallback
npc_d: [The default form.]
-> END

=== relay_a ===
# kind:talk
npc_c: [Relayed news.]
-> correa_a

// A graded choice point: exactly one #correct option, and not the ask.
=== correa_a ===
# kind:correa
npc_c: [A claim to set right.]
* [Option right. #stance:flat #correct]
    npc_c: [Reply.]
* [Option wrong. #stance:warm]
    npc_c: [Reply.]
* [Option ask. #stance:ask]
    npc_c: [Reply.]
* [... #stance:silence]
    npc_c: [beat]
- -> END
