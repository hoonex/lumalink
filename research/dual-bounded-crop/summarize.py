import json, sys
r=[json.loads(x) for x in open(sys.argv[1] if len(sys.argv)>1 else 'verified.jsonl')]
for x in r:
 s=x['shadowTrace'] or {}
 print(x['scenario'], x['angle'], x['v0']['time'], x['v1']['time'], x['armedAt'], x['promotions'],
       s.get('firstEvidence'),s.get('firstLocked'),s.get('samples'),s.get('rejected'),s.get('stop'),x['bad'])
assert all(not x['bad'] for x in r), 'wrong delivered data'
assert len(r)==11
print('stock exact',sum(x['v0']['message'] is not None for x in r))
print('candidate exact',sum(x['v1']['message'] is not None for x in r))
print('promoted',sum(x['promotions'] for x in r))
