-- Synthetic pi-durable 1.8.0 SQLite dump (schema 3), captured without closing the Harness.
-- Conversations 1, 7 and 13 hold a generation retry, a manual compaction retry and a replay-safe tool in execute.
PRAGMA foreign_keys=OFF;
BEGIN TRANSACTION;
CREATE TABLE durable_schema (
			singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
			version INTEGER NOT NULL CHECK (version >= 0)
		) STRICT;
INSERT INTO durable_schema VALUES(1,3);
CREATE TABLE durable_metadata (
			singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
			next_id TEXT NOT NULL,
			next_seq INTEGER NOT NULL
		) STRICT;
INSERT INTO durable_metadata VALUES(1,'44',31);
CREATE TABLE record_ids (
			id INTEGER PRIMARY KEY,
			record_type TEXT NOT NULL CHECK (record_type IN ('conversation', 'entry', 'task', 'submission', 'document'))
		) STRICT;
INSERT INTO record_ids VALUES(1,'conversation');
INSERT INTO record_ids VALUES(2,'document');
INSERT INTO record_ids VALUES(3,'document');
INSERT INTO record_ids VALUES(4,'document');
INSERT INTO record_ids VALUES(5,'document');
INSERT INTO record_ids VALUES(6,'document');
INSERT INTO record_ids VALUES(7,'conversation');
INSERT INTO record_ids VALUES(8,'document');
INSERT INTO record_ids VALUES(9,'document');
INSERT INTO record_ids VALUES(10,'document');
INSERT INTO record_ids VALUES(11,'document');
INSERT INTO record_ids VALUES(12,'document');
INSERT INTO record_ids VALUES(13,'conversation');
INSERT INTO record_ids VALUES(14,'document');
INSERT INTO record_ids VALUES(15,'document');
INSERT INTO record_ids VALUES(16,'document');
INSERT INTO record_ids VALUES(17,'document');
INSERT INTO record_ids VALUES(18,'document');
INSERT INTO record_ids VALUES(19,'entry');
INSERT INTO record_ids VALUES(20,'submission');
INSERT INTO record_ids VALUES(21,'task');
INSERT INTO record_ids VALUES(22,'entry');
INSERT INTO record_ids VALUES(23,'entry');
INSERT INTO record_ids VALUES(24,'entry');
INSERT INTO record_ids VALUES(25,'submission');
INSERT INTO record_ids VALUES(26,'task');
INSERT INTO record_ids VALUES(27,'entry');
INSERT INTO record_ids VALUES(28,'entry');
INSERT INTO record_ids VALUES(29,'submission');
INSERT INTO record_ids VALUES(30,'task');
INSERT INTO record_ids VALUES(31,'entry');
INSERT INTO record_ids VALUES(32,'task');
INSERT INTO record_ids VALUES(33,'entry');
INSERT INTO record_ids VALUES(34,'submission');
INSERT INTO record_ids VALUES(35,'task');
INSERT INTO record_ids VALUES(36,'entry');
INSERT INTO record_ids VALUES(37,'entry');
INSERT INTO record_ids VALUES(38,'entry');
INSERT INTO record_ids VALUES(39,'submission');
INSERT INTO record_ids VALUES(40,'task');
INSERT INTO record_ids VALUES(41,'entry');
INSERT INTO record_ids VALUES(42,'entry');
INSERT INTO record_ids VALUES(43,'task');
CREATE TABLE conversations (
			id INTEGER PRIMARY KEY,
			owner_conversation_id INTEGER,
			owner_task_id INTEGER,
			record TEXT NOT NULL CHECK (json_valid(record))
		) STRICT;
INSERT INTO conversations VALUES(1,NULL,NULL,'{"id":1}');
INSERT INTO conversations VALUES(7,NULL,NULL,'{"id":7}');
INSERT INTO conversations VALUES(13,NULL,NULL,'{"id":13}');
CREATE TABLE entries (
			id INTEGER PRIMARY KEY,
			conversation_id INTEGER NOT NULL,
			head INTEGER,
			commit_seq INTEGER NOT NULL,
			record TEXT NOT NULL CHECK (json_valid(record))
		) STRICT;
INSERT INTO entries VALUES(19,7,NULL,5,'{"model":[{"role":"user","content":"Fixture input 0","timestamp":1700000000000}],"kind":"pi.user","id":19,"conversationId":7}');
INSERT INTO entries VALUES(22,7,NULL,7,'{"model":[{"role":"system","content":"","toolsAdded":[{"name":"hold","description":"Synthetic active tool","parameters":{"type":"object"}}],"timestamp":1700000000000}],"kind":"pi.system","id":22,"conversationId":7,"byTaskId":21}');
INSERT INTO entries VALUES(23,7,NULL,8,'{"model":[{"role":"assistant","content":[{"type":"text","text":"Fixture answer 0"}],"api":"faux:1797091455244:j2vltuxcfbh","provider":"faux","model":"faux-1","usage":{"input":0,"output":4,"cacheRead":0,"cacheWrite":30,"totalTokens":34,"cost":{"input":0,"output":0,"cacheRead":0,"cacheWrite":0,"total":0}},"stopReason":"stop","timestamp":1797091455279,"thinkingLevel":"off"}],"kind":"pi.assistant","id":23,"conversationId":7,"byTaskId":21}');
INSERT INTO entries VALUES(24,7,NULL,9,'{"model":[{"role":"user","content":"Fixture input 1","timestamp":1700000000000}],"kind":"pi.user","id":24,"conversationId":7}');
INSERT INTO entries VALUES(27,7,NULL,12,'{"model":[{"role":"assistant","content":[{"type":"text","text":"Fixture answer 1"}],"api":"faux:1797091455244:j2vltuxcfbh","provider":"faux","model":"faux-1","usage":{"input":0,"output":4,"cacheRead":30,"cacheWrite":13,"totalTokens":47,"cost":{"input":0,"output":0,"cacheRead":0,"cacheWrite":0,"total":0}},"stopReason":"stop","timestamp":1797091455306,"thinkingLevel":"off"}],"kind":"pi.assistant","id":27,"conversationId":7,"byTaskId":26}');
INSERT INTO entries VALUES(28,7,NULL,13,'{"model":[{"role":"user","content":"Fixture input 2","timestamp":1700000000000}],"kind":"pi.user","id":28,"conversationId":7}');
INSERT INTO entries VALUES(31,7,NULL,16,'{"model":[{"role":"assistant","content":[{"type":"text","text":"Fixture answer 2"}],"api":"faux:1797091455244:j2vltuxcfbh","provider":"faux","model":"faux-1","usage":{"input":0,"output":4,"cacheRead":43,"cacheWrite":12,"totalTokens":59,"cost":{"input":0,"output":0,"cacheRead":0,"cacheWrite":0,"total":0}},"stopReason":"stop","timestamp":1797091455312,"thinkingLevel":"off"}],"kind":"pi.assistant","id":31,"conversationId":7,"byTaskId":30}');
INSERT INTO entries VALUES(33,1,NULL,21,'{"model":[{"role":"user","content":"Retry this fixture","timestamp":1700000000000}],"kind":"pi.user","id":33,"conversationId":1}');
INSERT INTO entries VALUES(36,1,NULL,23,'{"model":[{"role":"system","content":"","toolsAdded":[{"name":"hold","description":"Synthetic active tool","parameters":{"type":"object"}}],"timestamp":1700000000000}],"kind":"pi.system","id":36,"conversationId":1,"byTaskId":35}');
INSERT INTO entries VALUES(37,1,NULL,24,'{"model":[{"role":"assistant","content":[],"api":"faux:1797091455244:j2vltuxcfbh","provider":"faux","model":"faux-1","usage":{"input":0,"output":0,"cacheRead":0,"cacheWrite":31,"totalTokens":31,"cost":{"input":0,"output":0,"cacheRead":0,"cacheWrite":0,"total":0}},"stopReason":"error","errorMessage":"Synthetic provider overloaded","timestamp":1797091455317,"thinkingLevel":"off"}],"kind":"pi.assistant","id":37,"conversationId":1,"byTaskId":35}');
INSERT INTO entries VALUES(38,13,NULL,25,'{"model":[{"role":"user","content":"Start a tool","timestamp":1700000000000}],"kind":"pi.user","id":38,"conversationId":13}');
INSERT INTO entries VALUES(41,13,NULL,27,'{"model":[{"role":"system","content":"","toolsAdded":[{"name":"hold","description":"Synthetic active tool","parameters":{"type":"object"}}],"timestamp":1700000000000}],"kind":"pi.system","id":41,"conversationId":13,"byTaskId":40}');
INSERT INTO entries VALUES(42,13,NULL,28,'{"model":[{"role":"assistant","content":[{"type":"toolCall","id":"tool:1797091455344:32z08hs068e","name":"hold","arguments":{}}],"api":"faux:1797091455244:j2vltuxcfbh","provider":"faux","model":"faux-1","usage":{"input":0,"output":2,"cacheRead":0,"cacheWrite":29,"totalTokens":31,"cost":{"input":0,"output":0,"cacheRead":0,"cacheWrite":0,"total":0}},"stopReason":"toolUse","timestamp":1797091455344,"thinkingLevel":"off"}],"kind":"pi.assistant","id":42,"conversationId":13,"byTaskId":40}');
CREATE TABLE submissions (
			id INTEGER PRIMARY KEY,
			conversation_id INTEGER NOT NULL,
			request_id TEXT,
			status TEXT NOT NULL CHECK (status IN ('queued', 'placed', 'done', 'unanswered')),
			record TEXT NOT NULL CHECK (json_valid(record))
		) STRICT;
INSERT INTO submissions VALUES(20,7,'compaction-0','done','{"conversationId":7,"requestId":"compaction-0","type":"input","status":"done","entry":19,"id":20,"answer":23}');
INSERT INTO submissions VALUES(25,7,'compaction-1','done','{"conversationId":7,"requestId":"compaction-1","type":"input","status":"done","entry":24,"id":25,"answer":27}');
INSERT INTO submissions VALUES(29,7,'compaction-2','done','{"conversationId":7,"requestId":"compaction-2","type":"input","status":"done","entry":28,"id":29,"answer":31}');
INSERT INTO submissions VALUES(34,1,'generation-retry','placed','{"conversationId":1,"requestId":"generation-retry","type":"input","status":"placed","entry":33,"id":34}');
INSERT INTO submissions VALUES(39,13,'run-tool','placed','{"conversationId":13,"requestId":"run-tool","type":"input","status":"placed","entry":38,"id":39}');
CREATE TABLE documents (
			id INTEGER PRIMARY KEY,
			kind TEXT NOT NULL,
			family INTEGER NOT NULL CHECK (family IN (0, 1)),
			key_value TEXT NOT NULL,
			scope_kind TEXT NOT NULL CHECK (scope_kind IN ('session', 'conversation', 'task')),
			owner_id INTEGER NOT NULL,
			created_at INTEGER NOT NULL,
			retired_at INTEGER,
			record TEXT NOT NULL CHECK (json_valid(record))
		) STRICT;
INSERT INTO documents VALUES(2,'pi.live',0,'','conversation',1,1,NULL,'{"id":2,"kind":"pi.live","scope":{"kind":"conversation","conversationId":1},"history":"latest","fork":"initial","createdAt":1}');
INSERT INTO documents VALUES(3,'pi.inbox',0,'','conversation',1,1,NULL,'{"id":3,"kind":"pi.inbox","scope":{"kind":"conversation","conversationId":1},"history":"latest","fork":"initial","createdAt":1}');
INSERT INTO documents VALUES(4,'pi.usage',0,'','conversation',1,1,NULL,'{"id":4,"kind":"pi.usage","scope":{"kind":"conversation","conversationId":1},"history":"latest","fork":"initial","createdAt":1}');
INSERT INTO documents VALUES(5,'pi.provider',0,'','conversation',1,1,NULL,'{"id":5,"kind":"pi.provider","scope":{"kind":"conversation","conversationId":1},"history":"latest","fork":"initial","createdAt":1}');
INSERT INTO documents VALUES(6,'pi.agent',0,'','conversation',1,1,NULL,'{"id":6,"kind":"pi.agent","scope":{"kind":"conversation","conversationId":1},"history":"rewindable","fork":"asOf","createdAt":1}');
INSERT INTO documents VALUES(8,'pi.live',0,'','conversation',7,3,NULL,'{"id":8,"kind":"pi.live","scope":{"kind":"conversation","conversationId":7},"history":"latest","fork":"initial","createdAt":3}');
INSERT INTO documents VALUES(9,'pi.inbox',0,'','conversation',7,3,NULL,'{"id":9,"kind":"pi.inbox","scope":{"kind":"conversation","conversationId":7},"history":"latest","fork":"initial","createdAt":3}');
INSERT INTO documents VALUES(10,'pi.usage',0,'','conversation',7,3,NULL,'{"id":10,"kind":"pi.usage","scope":{"kind":"conversation","conversationId":7},"history":"latest","fork":"initial","createdAt":3}');
INSERT INTO documents VALUES(11,'pi.provider',0,'','conversation',7,3,NULL,'{"id":11,"kind":"pi.provider","scope":{"kind":"conversation","conversationId":7},"history":"latest","fork":"initial","createdAt":3}');
INSERT INTO documents VALUES(12,'pi.agent',0,'','conversation',7,3,NULL,'{"id":12,"kind":"pi.agent","scope":{"kind":"conversation","conversationId":7},"history":"rewindable","fork":"asOf","createdAt":3}');
INSERT INTO documents VALUES(14,'pi.live',0,'','conversation',13,4,NULL,'{"id":14,"kind":"pi.live","scope":{"kind":"conversation","conversationId":13},"history":"latest","fork":"initial","createdAt":4}');
INSERT INTO documents VALUES(15,'pi.inbox',0,'','conversation',13,4,NULL,'{"id":15,"kind":"pi.inbox","scope":{"kind":"conversation","conversationId":13},"history":"latest","fork":"initial","createdAt":4}');
INSERT INTO documents VALUES(16,'pi.usage',0,'','conversation',13,4,NULL,'{"id":16,"kind":"pi.usage","scope":{"kind":"conversation","conversationId":13},"history":"latest","fork":"initial","createdAt":4}');
INSERT INTO documents VALUES(17,'pi.provider',0,'','conversation',13,4,NULL,'{"id":17,"kind":"pi.provider","scope":{"kind":"conversation","conversationId":13},"history":"latest","fork":"initial","createdAt":4}');
INSERT INTO documents VALUES(18,'pi.agent',0,'','conversation',13,4,NULL,'{"id":18,"kind":"pi.agent","scope":{"kind":"conversation","conversationId":13},"history":"rewindable","fork":"asOf","createdAt":4}');
CREATE TABLE document_revisions (
			document_id INTEGER NOT NULL,
			seq INTEGER NOT NULL,
			kind TEXT NOT NULL CHECK (kind IN ('base', 'delta')),
			version INTEGER NOT NULL,
			content TEXT NOT NULL CHECK (json_valid(content)),
			PRIMARY KEY (document_id, seq)
		) STRICT;
INSERT INTO document_revisions VALUES(3,1,'base',1,'{"items":[]}');
INSERT INTO document_revisions VALUES(5,1,'base',1,'{"sessionId":"01a26aff-7122-7372-9c43-4c49a1d879da"}');
INSERT INTO document_revisions VALUES(6,1,'base',1,'{}');
INSERT INTO document_revisions VALUES(6,2,'base',1,'{"model":{"provider":"faux","modelId":"faux-1"},"extensions":["upgrade-fixture"]}');
INSERT INTO document_revisions VALUES(9,3,'base',1,'{"items":[]}');
INSERT INTO document_revisions VALUES(11,3,'base',1,'{"sessionId":"01a26aff-712c-7372-9c43-4c4b64af1746"}');
INSERT INTO document_revisions VALUES(12,3,'base',1,'{"model":{"provider":"faux","modelId":"faux-1"},"extensions":["upgrade-fixture"]}');
INSERT INTO document_revisions VALUES(15,4,'base',1,'{"items":[]}');
INSERT INTO document_revisions VALUES(17,4,'base',1,'{"sessionId":"01a26aff-712e-7372-9c43-4c4da78943fc"}');
INSERT INTO document_revisions VALUES(18,4,'base',1,'{"model":{"provider":"faux","modelId":"faux-1"},"extensions":["upgrade-fixture"]}');
INSERT INTO document_revisions VALUES(10,20,'base',1,'{"models":{"faux/faux-1":{"input":372,"output":12,"cacheRead":73,"cacheWrite":55,"totalTokens":512,"cost":{"input":0,"output":0,"cacheRead":0,"cacheWrite":0,"total":0}}},"tools":{}}');
INSERT INTO document_revisions VALUES(8,20,'base',3,'{"compactions":[{"taskId":32,"trigger":"manual","blocking":false,"attempt":1,"retry":{"at":1700000120000,"error":"Synthetic provider overloaded"}}]}');
INSERT INTO document_revisions VALUES(2,21,'base',3,'{"run":{"taskId":35,"inputs":[34],"turns":0,"first":33}}');
INSERT INTO document_revisions VALUES(2,24,'delta',3,'[["s",["generation"],{"attempt":1}],["s",["generation"],{"attempt":1,"retry":{"at":1700000120000,"error":"Synthetic provider overloaded"}}]]');
INSERT INTO document_revisions VALUES(4,24,'base',1,'{"models":{"faux/faux-1":{"input":0,"output":0,"cacheRead":0,"cacheWrite":31,"totalTokens":31,"cost":{"input":0,"output":0,"cacheRead":0,"cacheWrite":0,"total":0}}},"tools":{}}');
INSERT INTO document_revisions VALUES(14,28,'base',3,'{"run":{"taskId":40,"inputs":[39],"turns":1,"first":38},"tools":[{"callId":"tool:1797091455344:32z08hs068e","name":"hold","taskId":43,"status":"pending"}]}');
INSERT INTO document_revisions VALUES(16,28,'base',1,'{"models":{"faux/faux-1":{"input":0,"output":2,"cacheRead":0,"cacheWrite":29,"totalTokens":31,"cost":{"input":0,"output":0,"cacheRead":0,"cacheWrite":0,"total":0}}},"tools":{}}');
CREATE TABLE IF NOT EXISTS "tasks" (
			id INTEGER PRIMARY KEY,
			conversation_id INTEGER NOT NULL,
			kind TEXT NOT NULL,
			status TEXT NOT NULL CHECK (status IN ('pending', 'running', 'waiting', 'sleeping', 'completing', 'terminal')),
			abort_requested INTEGER NOT NULL CHECK (abort_requested IN (0, 1)),
			background INTEGER NOT NULL CHECK (background IN (0, 1)),
			record TEXT NOT NULL CHECK (json_valid(record))
		) STRICT;
INSERT INTO tasks VALUES(21,7,'pi.generation','terminal',0,0,'{"id":21,"conversationId":7,"kind":"pi.generation","version":3,"input":{},"background":false,"abortRequested":false,"state":{"status":"terminal","outcome":{"status":"completed","result":{"entryId":23}}},"startedAt":1700000000000,"endedAt":1700000000000}');
INSERT INTO tasks VALUES(26,7,'pi.generation','terminal',0,0,'{"id":26,"conversationId":7,"kind":"pi.generation","version":3,"input":{},"background":false,"abortRequested":false,"state":{"status":"terminal","outcome":{"status":"completed","result":{"entryId":27}}},"startedAt":1700000000000,"endedAt":1700000000000}');
INSERT INTO tasks VALUES(30,7,'pi.generation','terminal',0,0,'{"id":30,"conversationId":7,"kind":"pi.generation","version":3,"input":{},"background":false,"abortRequested":false,"state":{"status":"terminal","outcome":{"status":"completed","result":{"entryId":31}}},"startedAt":1700000000000,"endedAt":1700000000000}');
INSERT INTO tasks VALUES(32,7,'pi.compaction','sleeping',0,0,'{"id":32,"conversationId":7,"kind":"pi.compaction","version":1,"input":{"reason":"manual"},"background":false,"abortRequested":false,"state":{"status":"sleeping","checkpoint":{"phase":"retry","attempt":1,"model":{"provider":"faux","modelId":"faux-1"},"thinkingLevel":"off","streamOptions":{},"maxTokens":13107,"tail":31,"firstKept":31,"until":1700000120000},"until":1700000120000},"startedAt":1700000000000}');
INSERT INTO tasks VALUES(35,1,'pi.generation','sleeping',0,0,'{"id":35,"conversationId":1,"kind":"pi.generation","version":3,"input":{},"background":false,"abortRequested":false,"state":{"status":"sleeping","checkpoint":{"phase":"retry","attempt":1,"until":1700000120000},"until":1700000120000},"startedAt":1700000000000}');
INSERT INTO tasks VALUES(40,13,'pi.generation','waiting',0,0,'{"id":40,"conversationId":13,"kind":"pi.generation","version":3,"input":{},"background":false,"abortRequested":false,"state":{"status":"waiting","checkpoint":{"phase":"tools","assistant":42,"tools":[43],"pending":[]},"on":[43],"policy":"allSettled"},"startedAt":1700000000000}');
INSERT INTO tasks VALUES(43,13,'pi.tool','running',0,0,'{"id":43,"conversationId":13,"kind":"pi.tool","version":4,"input":{"kind":"model","assistant":42,"callId":"tool:1797091455344:32z08hs068e"},"owner":40,"background":false,"abortRequested":false,"state":{"status":"running","checkpoint":{"phase":"execute","arguments":{},"replay":"safe"}},"startedAt":1700000000000}');
CREATE INDEX conversations_by_owner_conversation ON conversations (owner_conversation_id, id);
CREATE INDEX conversations_by_owner_task ON conversations (owner_task_id, id);
CREATE INDEX entries_by_conversation ON entries (conversation_id, id DESC);
CREATE INDEX entry_heads_by_conversation ON entries (conversation_id, id DESC) WHERE head IS NOT NULL;
CREATE INDEX submissions_by_request ON submissions (conversation_id, request_id);
CREATE INDEX submissions_by_conversation ON submissions (conversation_id, id);
CREATE INDEX submissions_by_status ON submissions (status, id);
CREATE INDEX documents_by_address
			ON documents (kind, scope_kind, owner_id, family, key_value, created_at DESC, retired_at);
CREATE INDEX documents_by_scope ON documents (scope_kind, owner_id, id);
CREATE INDEX documents_by_scope_kind ON documents (scope_kind, owner_id, kind, id);
CREATE INDEX document_revisions_by_kind ON document_revisions (document_id, kind, seq DESC);
CREATE INDEX tasks_by_status ON tasks (status, id);
CREATE INDEX tasks_by_conversation ON tasks (conversation_id, id);
CREATE INDEX tasks_by_kind ON tasks (kind, id);
CREATE INDEX tasks_by_abort_requested ON tasks (abort_requested, id);
CREATE INDEX tasks_by_background ON tasks (background, id);
COMMIT;
