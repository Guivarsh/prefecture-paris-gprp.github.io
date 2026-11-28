import json,sys,datetime,collections
from zoneinfo import ZoneInfo
d=json.load(open(sys.argv[1]))['collections']; cfg=d['config']['main']
def prog(x,bar):
    out=[];prev=0;tot=0
    for t in bar:
        hi=t['jusqua']
        if x<=prev: break
        b=(min(x,hi) if hi is not None else x)-prev
        m=round(b*t['taux']/100); out.append(m); tot+=m; prev=hi if hi is not None else x
        if hi is None: break
    return tot
bad=collections.Counter(); n=0
for k,v in d['declarations'].items():
    n+=1
    r=v['ca']-v['charges']-v['masse']
    if r!=v['resultat']: bad['resultat']+=1
    ib=prog(max(r,0),cfg['baremeIS'])
    ex=v.get('exoneration')
    if v['detail']['cotBase']=='individuel':
        cb=sum(prog(s['salaire'],cfg['baremeCot']) for s in v['salaries'])
    else:
        cb=prog(v['masse'],cfg['baremeCot'])
    if ex:
        if ex['impotBrut']!=ib: bad['impotBrut_exo']+=1
        if ex['cotisationsBrutes']!=cb: bad['cotBrut_exo']+=1; 
        imp=ib-round(ib*ex['tauxIS']/100); cot=cb-round(cb*ex['tauxCot']/100)
    else: imp,cot=ib,cb
    if v.get('taxationOffice') is None and imp!=v['impot']: bad['impot']+=1; print('impot',k,imp,v['impot'],v['detail']['cotBase'])
    if v.get('taxationOffice') is None and cot!=v['cotisations']: bad['cot']+=1; print('cot',k,cot,v['cotisations'],v['detail']['cotBase'],v['masse'])
    maj=round((v['impot']+v['cotisations'])*v['majPct']/100)
    if maj!=v['majoration']: bad['maj']+=1; print('maj',k,maj,v['majoration'],v['majPct'],v['enRetard'])
    if v['impot']+v['cotisations']+v['majoration']-v['credit']!=v['total']: bad['total']+=1; print('total',k,v['total'],v['impot'],v['cotisations'],v['majoration'],v['credit'],v.get('bonus'),v.get('mecenat'),v.get('compensation'))
    # lateness
    y,w=v['periode'].split('-S'); mon=datetime.date.fromisocalendar(int(y),int(w),1)
    dl=datetime.datetime.combine(mon+datetime.timedelta(days=8),datetime.time(23,59,59),ZoneInfo('Europe/Paris'))
    dep=datetime.datetime.fromisoformat(v['depotAt'].replace('Z','+00:00'))
    if (dep>dl)!=v['enRetard']: bad['retard']+=1; print('retard',k,v['periode'],v['depotAt'],v['enRetard'],v['majPct'])
print(n,dict(bad))
print('majPct values',collections.Counter(v['majPct'] for v in d['declarations'].values()))
