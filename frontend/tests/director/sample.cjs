const approach = 'witness';
const position = '先核对本周的公告';
const facts = '本周五可归还本周图书，周六闭馆。';
const opening = '周六去还书吗？';
const payoff = '本周借阅的书，可以周五归还。';
const brief = {audience:'本周新办借书证的读者',decision:'决定还书日期',position,answer:payoff,gap:'下周安排待定',approach};
module.exports = {
  approach, position, facts, headline:'哪天来还书',intro:'查看两份公告',commentary:'留意适用范围',choice:'按日期说',comparison:'核对范围',label:'借阅练习',
  materials:[
    {number:1,title:'开放日',quote:'周六闭馆。',observation:'周六不能到馆',question:'闭馆前哪天能还书？'},
    {number:2,title:'还书通知',quote:payoff,observation:'周五可以还书',question:'哪些书可以归还？'}
  ],
  report:'两份材料给出了明确时间',
  topics:[{numbers:[1,2],title:'本周几能还书',angle:'对照两份公告',reason:'避免白跑',business:'图书借还',brief}],
  ideas:['读者','工作人员'].map((speaker,i)=>({title:speaker+'的安排',detail:i?'先说明原因':'先说周五',speaker,answer:payoff,approach})),
  parts:[{title:'疑问',detail:opening,quote:'周六闭馆。',basis:'闭馆通知',turn:'找开放日'},{title:'回答',detail:payoff,quote:payoff,basis:'借阅通知',turn:'限定本周'}],
  draft:{text:opening+'周六闭馆。'+payoff,check:'日期已核对',review:{opening,payoff,voice:'自然提问',facts,gap:'下周待定'}}
};
