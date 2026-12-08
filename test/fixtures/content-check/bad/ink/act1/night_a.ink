// Planted errors for the content checker's tests. Each "expect:" comment names the
// findings reported on the next line that is not a comment.

// expect: E-VAR
VAR count_a = 1

=== talk_a ===
# kind:talk
// expect: E-LINE
[A line with no speaker.]
// expect: E-TAG-UNKNOWN
npc_a: [A line.] #mood:x
// expect: E-TAG-VALUE
npc_a: [A line.] #truth:maybe
// expect: E-MARKUP
npc_a: [A line about] [[place:Somewhere|where_a]].
// expect: E-AUTHOR-MARK
npc_a: [A line] TK.
// expect: E-NUM-TAG
npc_a: [A line.] #heat:2
// expect: E-NUM-EVENT
npc_a: [A line.] #event:ev_missing
// expect: E-NUM-HOUSE
npc_a: [A line.] #house:house_missing
// expect: E-REF-THREAD
npc_a: [A line.] #thread:thread_missing
// expect: E-REF-CRUMB
npc_a: [A line.] #crumb:crumb_missing
// expect: E-FLAG-UNDECLARED
npc_a: [A line.] #set:flag_missing
// expect: E-REF-ANCHOR
npc_a: [[who:Person A|who_missing]] [line.] #truth:true #thread:thread_a
// expect: E-ANCHOR-KIND
npc_a: [[who:Day A|when_a]] [line.] #truth:true #thread:thread_a
// expect: E-ANCHOR-SLOT
npc_a: [[what:Thing A|what_a]] [line.] #truth:true #thread:thread_a
// expect: E-ANCHOR-TAGS
npc_a: [[who:Person A|who_a]] [line.] #thread:thread_a
// expect: E-ANCHOR-COUNT
npc_a: [[who:Person A|who_a]] [[who:Person B|who_b]] [[when:Day A|when_a]]. #truth:true #thread:thread_a
// expect: E-ANCHOR-PLANTED
npc_a: [[who:Person A|who_a]] [[when:Day A|when_a]]. #truth:planted #thread:thread_a
// expect: E-ANCHOR-EMBELLISHED
npc_a: [[who:Person A|who_a]] [[when:Day A|when_a]]. #truth:embellished #thread:thread_a
// expect: E-GLOSS-MISSING
npc_a: [Una línea.] #lang:es
// expect: E-GLOSS-ANCHORS
npc_a: [[who:El a|who_a]] [[when:el día|when_a]]. #lang:es #gloss:[[who:Person A|who_a]]. #truth:true #thread:thread_a
// expect: E-EXPR-PATH
{ test("wek >= 2"):
    npc_a: [A gated line.]
}
// expect: E-EXPR-TYPE
{ test("heat and true"):
    npc_a: [A gated line.]
}
// expect: E-EXPR-VALUE
{ test("night.slip == 'great'"):
    npc_a: [A gated line.]
}
// expect: E-EXPR-ID
{ test("seen.knot_missing"):
    npc_a: [A gated line.]
// expect: W-INK E-LINE
else:
    npc_a: [Ink reads the line above as text.]
}
// expect: W-REG-EXPR
npc_a: [A line.] #expr:sad
// expect: W-REG-TELL
npc_a: [A line.] #tell:tell_missing
// expect: W-REG-ACT
npc_a: [A line.] #act:act_missing
// expect: E-HEADER-TAG-PLACE
npc_a: [A line.] #once
// expect: E-HEADER-TAG-PLACE
#accept_bump
npc_a: [A line.]
-> choices_a

=== choices_a ===
# kind:exchange
npc_a: [A question.]
// expect: E-CHOICE-SILENCE
* [Option one. #stance:flat]
    npc_a: [Reply.]
// expect: E-CHOICE-STANCE
* [Option two. #stance:flat]
    npc_a: [Reply.]
// expect: E-CHOICE-WORDS
* [One two three four five six seven eight nine ten eleven. #stance:warm]
    npc_a: [Reply.]
- -> choices_b

=== choices_b ===
# kind:exchange
npc_a: [A question.]
* [Option one. #stance:flat]
    npc_a: [Reply.]
// expect: E-CHOICE-TAG-PLACE
* [Option two.] #stance:warm
    npc_a: [Reply.]
* [... #stance:silence]
    npc_a: [beat]
- -> correa_a

=== correa_a ===
# kind:correa
npc_a: [A claim to set right.]
// expect: E-CORRECT-COUNT
* [Option one. #stance:flat #correct]
    npc_a: [Reply.]
* [Option two. #stance:warm #correct]
    npc_a: [Reply.]
* [... #stance:silence]
    npc_a: [beat]
- npc_a: [Another claim.]
* [Option three. #stance:flat]
    npc_a: [Reply.]
// expect: E-CORRECT-ASK
* [Option four. #stance:ask #correct]
    npc_a: [Reply.]
* [... #stance:silence]
    npc_a: [beat]
- -> END

// expect: E-KNOT-HEADER W-ORPHAN-KNOT
=== no_kind_a ===
npc_a: [A line.]
// expect: E-REF-BARK
npc_a: [A line.] #order:order_missing
-> END
