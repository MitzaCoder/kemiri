package io.github.mitzacoder.kemiri

import io.github.mitzacoder.kemiri.features.inspector.*
import io.github.mitzacoder.kemiri.protocol.InspectorResponseTimeline
import io.github.mitzacoder.kemiri.navigation.*
import org.junit.Assert.*
import org.junit.Test

class InspectorTest {
    private fun part(id: Int, kind: String = "results", label: String = "read", from: Int = 0, until: Int = 3) =
        Part(contentId=id.toDouble(),entry=id.toDouble(),index=0.0,position=id.toDouble(),from=from.toDouble(),until=until.toDouble(),
            source="Recording",kind=kind,label=label,bytes=100.0)
    private fun model(vararg parts: Part) = InspectorModel(InspectorResponseTimeline(
        listOf(100.0,300.0,200.0).mapIndexed { i, tokens -> Request(at=0.0, model="fixture",wake="user",summary=i==2,
            startWorker=false,prompt=tokens,read=0.0,write=0.0,output=0.0,cost=if(i==2) null else 1.0,readCost=.1,newCost=.3,miss=0.0,reason="") },
        parts=parts.toList(),family=emptyList()))

    @Test fun costsUseInputAndCacheOnlyAndKeepUnknownPrices() {
        val data=model(part(1,"tools"),part(2,until=2))
        assertNull(data.items[0].cost)
        assertEquals(.4,data.items[1].cost!!,.0001)
        assertEquals(200.0,data.items[1].carried,.0001)
        assertEquals(100.0,data.items[1].size,.0001)
        assertEquals(200.0,data.columns.last().fixed,.0001)
        assertEquals(data.items[1],sortItems(data.items,Sort.Cost,true).first())
    }
    @Test fun repeatsAreSimultaneousAndCallsRuleOutUnusedTools() {
        val data=model(part(1,until=1),part(1,from=1),part(1,from=2),part(2,"tools"),part(3,"tools","board"))
        assertEquals(2,data.items.first().copies)
        assertEquals(3,data.hints.first().rows.size)
        assertEquals("board",data.hints.first { it.title.startsWith("No matching") }.rows.single().part.label)
        assertEquals(1,model(part(1,until=1),part(1,from=1)).items.first().copies)
    }
    @Test fun comparisonsDistinguishReorderingPatchesAndSummaryCuts() {
        val a=part(1,"files","context");val b=part(2);val c=part(3)
        val change=compareParts(listOf(a,b,c),listOf(c,a,b,part(4,"files","context")),false)
        assertEquals(listOf(c),change.moved)
        assertTrue(change.edits.single().retained)
        val newer=b.copy(entry=5.0,recordingId=2.0)
        assertEquals(listOf(b),compareParts(listOf(b,c,newer),listOf(c,newer),true).removed)
        assertEquals(listOf(a),compareParts(emptyList(),listOf(a),false).added)
    }
    @Test fun inspectorIdentityStaysScopedToTheWorker() {
        val chat=Destination.Chat("demo","project","main")
        val worker=chat.copy(workerId="review")
        assertEquals(worker,Destination.Inspector(worker).chatRoute())
        assertNotEquals(Destination.Inspector(chat).screenStateKey(),Destination.Inspector(worker).screenStateKey())
    }
}
