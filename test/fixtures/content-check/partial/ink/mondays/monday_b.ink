// A partial tree: this knot is played from outside it, and reads ids defined outside it.
=== monday_b ===
# kind:monday
npc_a: [A line.] #set:flag_far #thread:thread_far
{ test("seen.knot_far and flag.flag_far"):
    npc_a: [A gated line.]
}
-> END
