import random, math, statistics
S=('AB/AB/AB','AB/BA/AB','AB/PA/AB','AB/PB/AB','AB/PAB/AB')
D=[22.06,33.82,22.06] # nominal full optical pass per chunk including .5s
def completion(sequence, lose):
    got=set(); t=0
    for i,group in enumerate(sequence.split('/')):
        for j,c in enumerate(group):
            start=t; t+=D[i]
            if not lose(i,j,c,start,t):
                got.add(c)
                if len(got)>=2:return t
    return None
EV={
 'early missing': lambda i,j,c,s,t:i==0 and j==0,
 'late missing': lambda i,j,c,s,t:i==0 and j==1,
 'both first missing': lambda i,j,c,s,t:i==0,
 'same first slot each pass':lambda i,j,c,s,t:j==0,
 'same last slot each pass':lambda i,j,c,s,t:j==1,
 'same A every pass':lambda i,j,c,s,t:c=='A',
 'same B every pass':lambda i,j,c,s,t:c=='B',
 'boundary blackout (35–54s)':lambda i,j,c,s,t:max(s+.5,35)<min(t,54),
}
for k,f in EV.items():print(k,[round(completion(s,f),2) if completion(s,f)!=None else None for s in S])
print('schedules',S)
for label in ['balanced iid .25','slow retry stronger','position-correlated','content-correlated A/B','burst uniform start (25..68) duration 15s']:
  out={s:[] for s in S};ran=random.Random(20261203)
  for _ in range(60000):
    loss=[[ran.random() for j in range(3)] for i in range(3)]
    sticky=ran.randrange(2);content=ran.choice('AB');blackout=ran.uniform(25,68)
    def lose(i,j,c,s,t):
      if label=='balanced iid .25':return loss[i][j]<.25
      if label=='slow retry stronger':return loss[i][j]<[.30,.15,.30][i]
      if label=='position-correlated':return loss[i][j]<(.65 if j==sticky else .08)
      if label=='content-correlated A/B':return loss[i][j]<(.65 if c==content else .08)
      return max(s+.5,blackout)<min(t,blackout+15)
    for s in S:
      x=completion(s,lose)
      if x is not None:out[s].append(round(x,2))
  for s,a in out.items():
    a.sort(); val=lambda i: a[i-1] if i<=len(a) else 'fail'
    print(label,s,f'{100*len(a)/60000:.2f}',val(30000),val(54000),round(statistics.mean(a),2),*[round(100*sum(t<=h for t in a)/60000,2) for h in (77.94,111.76,155.88,189.70)])
