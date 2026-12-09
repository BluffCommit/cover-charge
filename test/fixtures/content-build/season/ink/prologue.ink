// Synthetic opening scene for the build's tests: the shape of one, placeholder lines only.
=== fx_scene ===
# kind:beat
# once
npc_a: [beat] #act:act_a
npc_b: [A first line.]
* [Do the thing. #act:act_you]
    -> done_it
* [... #stance:silence]
    -> answer

= done_it
npc_a: [beat] #event:ev_a
-> answer

= answer
* [Option one. #stance:deflect]
    you: [beat] [Answer one.]
* [Option two. #stance:warm]
    you: [beat] [Answer two.]
* [Option three. #stance:flat]
    you: [beat] [Answer three.]
* [Option four. #stance:redirect]
    you: [beat] [Answer four.]
* [... #stance:silence]
- npc_a: [A question.] #expr:warm
* [Option five. #stance:flat]
    #set:flag_out_a
* [... #stance:silence]
- you: [beat] #wait:hold:letter
{ test("flag.flag_out_a"):
    npc_a: [The branch line.]
}
npc_b: [A last line, {m:sir|f:madam}.]
-> END
