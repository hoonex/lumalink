import json,sys
from collections import defaultdict
r=[json.loads(x) for x in open(sys.argv[1] if len(sys.argv)>1 else 'results.jsonl')]
groups=defaultdict(list)
for x in r: groups[x['scenario'],x['cold']].append(x)
for (scenario,cold), rr in groups.items():
 print(f"{scenario:23s} {'cold' if cold else 'near':4s}",[(x['angle'],x['time']['wide'],x['time']['focus'],x['nearFirstFocus'],x['detailSamples'],x['wLocks'],x['fLocks'],x['minScale']) for x in rr])
 print(f"{'':28s}",[(x['nearWide'] if 'nearWide' in x else x['eventCount']['nearWide'],x['eventCount']['nearFocus'], x['afterBaseHints'],x['afterDetailHints'],x['trace'][:6]) for x in rr])
wide=sum(x['time']['wide'] is not None for x in r);focus=sum(x['time']['focus'] is not None for x in r)
gain=sum(x['time']['wide'] is None and x['time']['focus'] is not None for x in r)
err=sum(len(x['wrong']) for x in r)
print(f'TOTAL {len(r)}, WIDE {wide}, FOCUS {focus}, GAIN {gain}, WRONG {err}')
