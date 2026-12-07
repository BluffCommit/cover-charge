=== monday_a ===
# kind:monday
{
- test("report.thread_a.stamp == 'raw'"):
    npc_d: [Raw response.]
- test("report.thread_a.slots >= 2 and report.thread_a.hit"):
    npc_d: [Sure response.]
    {
    - test("report.thread_a.acted == date"):
        npc_d: [Acted on.]
    - else:
        npc_d: [Kept.]
    }
- else:
    npc_d: [Weak response.]
}
-> END
