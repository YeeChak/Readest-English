/*
ECDICT (skywind3000/ECDICT), npm ecdict 0.0.4; adapted pronunciations, tags and translations.
MIT License

Copyright (c) 2022 Yan

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

Princeton WordNet via wordnet-db 3.1.14; selected definitions and examples.
WordNet Release 3.0

This software and database is being provided to you, the LICENSEE, by  
Princeton University under the following license.  By obtaining, using  
and/or copying this software and database, you agree that you have  
read, understood, and will comply with these terms and conditions.:  
  
Permission to use, copy, modify and distribute this software and  
database and its documentation for any purpose and without fee or  
royalty is hereby granted, provided that you agree to comply with  
the following copyright notice and statements, including the disclaimer,  
and that the same appear on ALL copies of the software, database and  
documentation, including modifications that you make for internal  
use or for distribution.  
  
WordNet 3.0 Copyright 2006 by Princeton University.  All rights reserved.  
  
THIS SOFTWARE AND DATABASE IS PROVIDED "AS IS" AND PRINCETON  
UNIVERSITY MAKES NO REPRESENTATIONS OR WARRANTIES, EXPRESS OR  
IMPLIED.  BY WAY OF EXAMPLE, BUT NOT LIMITATION, PRINCETON  
UNIVERSITY MAKES NO REPRESENTATIONS OR WARRANTIES OF MERCHANT-  
ABILITY OR FITNESS FOR ANY PARTICULAR PURPOSE OR THAT THE USE  
OF THE LICENSED SOFTWARE, DATABASE OR DOCUMENTATION WILL NOT  
INFRINGE ANY THIRD PARTY PATENTS, COPYRIGHTS, TRADEMARKS OR  
OTHER RIGHTS.  
  
The name of Princeton University or Princeton may not be used in  
advertising or publicity pertaining to distribution of the software  
and/or database.  Title to copyright in this software, database and  
any associated documentation shall at all times remain with  
Princeton University and LICENSEE agrees to preserve same.  

*/
import type { CefrLevel } from '@/services/vocabulary/types';

const words = `abandon|əˈbændən|verb|leave behind|抛弃|We had to abandon the car.|3|3|CET4,CET6,TOEFL,GRE,Academic
ability|əˈbɪlɪtɪ|noun|skill or power to do something|能力|She has the ability to lead.|3|2|CET4,TOEFL,IELTS,Academic
absence|ˈæbsəns|noun|the state of being absent|缺席，缺乏|He was surprised by the absence of any explanation.|3|3|CET4,CET6,TOEFL
absorb|əbˈsɔːb|verb|take in|吸收|Plants absorb water through their roots.|3|3|CET4,CET6,TOEFL,IELTS,GRE
abstract|ˈæbstrækt|adj|concerned with ideas rather than objects|抽象的|Time is an abstract concept.|4|4|CET4,CET6,TOEFL,IELTS,GRE,Academic
abundance|əˈbʌndəns|noun|a large supply|丰富|We found an abundance of fresh fruit.|4|4|CET6,TOEFL,IELTS,GRE
abundant|əˈbʌndənt|adj|present in large amounts|丰富的|Fish are abundant here.|5|5|CET4,TOEFL,GRE,Academic
academic|ˌækəˈdemɪk|adj|related to study or research|学术的|He writes for an academic journal.|3|2|CET4,CET6,TOEFL,IELTS,GRE,Academic
accent|ˈæksənt|noun|a distinctive way of pronouncing words|口音|He speaks with a Scottish accent.|4|4|CET4
accept|əkˈsept|verb|consider or hold as true|接受，承认|I cannot accept the dogma of this church.|2|2|CET4
accessible|əkˈsesəbl|adj|easy to reach or use|可到达的|The island is accessible by boat.|4|4|CET6,TOEFL,IELTS,GRE
acclaim|əˈkleɪm|noun|enthusiastic approval|喝彩，欢呼|The book met with modest acclaim.|6|6|TOEFL,IELTS,GRE
accommodating|əˈkɒmədeɪtɪŋ|adj|helpful in bringing about a harmonious adaptation|与人方便的，肯通融的|The warden was always accommodating in allowing visitors in.|6|6|TOEFL,GRE
accounting|əˈkaʊntɪŋ|noun|the practice of recording financial transactions|会计学|She studied accounting at college.|4|4|TOEFL,IELTS
accurate|ˈækjʊrət|adj|free from errors|准确的|We need an accurate map.|3|3|CET4,CET6,TOEFL,IELTS,GRE,Academic
achieve|əˈtʃiːv|verb|succeed in reaching|实现|We can achieve our goal.|3|2|CET4,CET6,TOEFL,IELTS,Academic
acquire|əˈkwaɪə|verb|gain or obtain|获得|Children acquire language through play.|3|3|CET4,CET6,TOEFL,IELTS,Academic
activity|ækˈtɪvɪtɪ|noun|any specific behavior|活动，行动|They avoided all recreational activity.|2|1|CET4,IELTS
actual|ˈæktʃʊəl|adj|presently existing in fact and not merely potential or possible|真实的，实际的|The predicted temperature and the actual temperature were markedly different.|2|2|CET4,TOEFL
acute|əˈkjuːt|adj|very severe|剧烈的|She felt acute pain in her leg.|4|4|CET4,CET6,TOEFL,IELTS,GRE
adapt|əˈdæpt|verb|change to suit new conditions|适应|Birds adapt to city life.|3|3|CET4,CET6,TOEFL,IELTS,GRE,Academic
adequate|ˈædɪkwət|adj|enough for a purpose|足够的|We have adequate supplies.|3|3|CET4,CET6,TOEFL,IELTS,GRE,Academic
adhere|ədˈhɪə|verb|be compatible or in accordance with|依附，粘着|You must adhere to the rules.|5|5|CET4,CET6,TOEFL,IELTS,GRE
admission|ədˈmɪʃən|noun|the act of admitting someone to enter|准许进入，入场费|The surgery was performed on his second admission to the clinic.|3|3|CET4,CET6,TOEFL,IELTS,GRE
advantage|ədˈvɑːntɪdʒ|noun|the quality of having a superior or more favorable position|优点，便利|The experience gave him the advantage over me.|2|2|CET4
advertise|ˈædvətaɪz|verb|call attention to|做广告，通知|Please don't advertise the fact that he has AIDS.|4|4|CET4,CET6,IELTS,GRE
advocate|ˈædvəkeɪt|verb|support publicly|倡导|They advocate shorter working hours.|3|3|CET4,CET6,TOEFL,IELTS,GRE,Academic
affection|əˈfekʃən|noun|a positive feeling of liking|影响，病|He had trouble expressing the affection he felt.|4|4|CET4,CET6,TOEFL,IELTS,GRE
affect|əˈfekt|verb|cause a change in|影响|Rain can affect the harvest.|3|2|CET4,CET6,TOEFL,IELTS,Academic
afford|əˈfɔːd|verb|be able to spare or give up|买得起，足以|I can't afford to spend two hours with this person.|3|3|CET4,CET6,TOEFL,IELTS
agency|ˈeɪdʒənsɪ|noun|an organization providing a service|机构|She works for a travel agency.|2|1|CET4,IELTS
age|eɪdʒ|noun|how long something has existed|年龄，老年|It was replaced because of its age.|2|1|TOEFL,IELTS
aim|eɪm|noun|an anticipated outcome that is intended or that guides your planned actions|目标，瞄准|It was created with the conscious aim of answering immediate needs.|3|3|CET4,CET6,TOEFL,IELTS
ajar|əˈdʒɑː|adj|slightly open|微开的，半开的|The door was ajar.|6|6|TOEFL
alacrity|əˈlækrətɪ|noun|liveliness and eagerness|敏捷，轻快|He accepted with alacrity.|6|6|GRE
alleviate|əˈliːvɪeɪt|verb|make less painful|减轻|Rest can alleviate the pain.|5|5|CET6,TOEFL,IELTS,GRE,Academic
allow|əˈlaʊ|verb|make it possible through a specific action or lack of action for something to happen|允许，同意给予|This sealed door won't allow the water come into the basement.|2|1|CET4
altitude|ˈæltɪtjuːd|noun|elevation especially above sea level or above the earth's surface|高度，海拔|The altitude gave her a headache.|5|5|CET4,CET6,TOEFL,IELTS
amazing|əˈmeɪzɪŋ|adj|surprising greatly|令人惊异的|She does an amazing amount of work.|3|3|TOEFL,IELTS
ambiguity|ˌæmbɪˈgjuːɪtɪ|noun|uncertainty about meaning|歧义|The wording leaves room for ambiguity.|5|5|CET6,IELTS,Academic
ambiguous|æmˈbɪgjʊəs|adj|open to more than one interpretation|有歧义的|The wording was ambiguous.|5|5|CET6,TOEFL,IELTS,GRE,Academic
ambition|æmˈbɪʃən|noun|a cherished desire|野心，志向|His ambition is to own his own business.|4|4|CET4,CET6,TOEFL,IELTS
analysis|əˈnæləsɪs|noun|careful study of the parts of something|分析|The report includes a detailed analysis.|3|2|CET4,CET6,TOEFL,IELTS,Academic
anathema|əˈnæθəmə|noun|a detested person|令人厌恶的人，强烈的遣责|He is an anathema to me.|6|6|GRE
animated|ˈænɪmeɪtɪd|adj|having life or vigor or spirit|活生生的，能活动的|An animated and expressive face.|5|5|TOEFL,GRE
annuity|əˈnjuːɪtɪ|noun|income from capital investment paid in a series of regular payments|年金，年金保险|His retirement fund was set up to be paid as an annuity.|6|6|IELTS
antagonize|ænˈtægənaɪz|verb|provoke the hostility of|使对抗，使敌对|Don't antagonize your boss.|6|6|TOEFL,GRE
antithesis|ænˈtɪθɪsɪs|noun|exact opposite|对偶，对照|His theory is the antithesis of mine.|6|6|GRE
apparent|əˈpærənt|adj|clearly revealed to the mind or the senses or judgment|清晰可见的，显然的|The effects of the drought are apparent to anyone who sees the parched fields.|3|3|CET4,CET6,IELTS
appealing|əˈpiːlɪŋ|adj|able to attract interest or draw favorable attention|有感染力的，动人的|He added an appealing and memorable figure to popular American mythology.|5|5|CET6,TOEFL
appointment|əˈpɒɪntmənt|noun|the act of putting a person into a non-elective position|约会，委任的职位|The appointment had to be approved by the whole committee.|3|3|CET4,CET6,TOEFL,IELTS
apposite|ˈæpəʊzɪt|adj|being of striking appropriateness and pertinence|贴切的，合适的|The successful copywriter is a master of apposite and evocative verbal images.|6|6|GRE
approach|əˈprəʊtʃ|noun|way of dealing with something|方法|Try a different approach.|3|2|CET4,CET6,TOEFL,IELTS,GRE,Academic
appropriate|əˈprəʊprɪət|adj|right for the situation|恰当的|Is this an appropriate time?|3|2|CET4,CET6,TOEFL,IELTS,GRE,Academic
approve|əˈpruːv|verb|give sanction to|赞同，核准|I approve of his educational policies.|3|3|CET4,CET6,TOEFL
arbiter|ˈɑːbɪtə|noun|someone with the power to settle matters at will|仲裁人，裁决者|She was the final arbiter on all matters of fashion.|6|6|GRE
argue|ˈɑːgjʊ|verb|give reasons for a view|论证|Some argue that taxes should fall.|3|2|CET4,CET6,IELTS,Academic
argument|ˈɑːgjʊmənt|noun|a fact or assertion offered as evidence that something is true|争论，论证|It was a strong argument that his hypothesis was true.|2|2|CET4,IELTS
armory|ˈɑːmərɪ|noun|a collection of resources|纹章，纹章学|He dipped into his intellectual armory to find an answer.|6|6|TOEFL,GRE
array|əˈreɪ|noun|a large variety|一系列|The store offers an array of tools.|4|4|CET6,TOEFL,IELTS,GRE
assay|əˈseɪ|noun|an appraisal of the state of affairs|试验，化验|They made an assay of the contents.|6|6|GRE
assess|əˈses|verb|judge the value or extent of|评估|We need to assess the damage.|3|3|CET4,CET6,TOEFL,IELTS,GRE,Academic
assiduous|əˈsɪdjʊəs|adj|showing persistent effort|勤勉的|He was an assiduous student.|6|6|TOEFL,GRE
associate|əˈsəʊʃɪeɪt|noun|a person who joins with others in some activity or endeavor|同伴，伙伴|He had to consult his associate before continuing.|2|2|CET4,CET6,TOEFL,IELTS,GRE
assorted|əˈsɔːtɪd|adj|consisting of a haphazard assortment of different kinds|各种各样的，分类的|An arrangement of assorted spring flowers.|5|5|TOEFL,IELTS,GRE
assumption|əˈsʌmpʃən|noun|a statement that is assumed to be true and from which a conclusion can be drawn|假定，自负|On the assumption that he has been injured we can infer that he will not play.|3|3|CET4,CET6,TOEFL,IELTS,GRE
astonishing|əˈstɒnɪʃɪŋ|adj|surprising greatly|令人惊讶的|The dog was capable of astonishing tricks.|5|5|TOEFL
astonishment|əˈstɒnɪʃmənt|noun|the feeling that accompanies something extremely surprising|惊异，惊愕|He looked at me in astonishment.|6|6|CET6
astute|əˈstjuːt|adj|quick to judge a situation well|精明的|She made an astute observation.|6|6|TOEFL,GRE
atmosphere|ˈætməsfɪə|noun|a particular environment or surrounding influence|大气，空气|There was an atmosphere of excitement.|3|3|CET4,CET6,TOEFL,Academic
augury|ˈɔːgjʊrɪ|noun|an event that is experienced as indicating important things to come|预兆，占卜|He hoped it was an augury.|6|6|GRE
auspices|ˈɔːspɪsɪz|noun|kindly endorsement and guidance|赞助，主办|The tournament was held under the auspices of the city council.|6|6|TOEFL,GRE
authentic|ɔːˈθentɪk|adj|genuine|真实的|Is the painting authentic?|4|4|CET6,TOEFL,IELTS,GRE
authority|ɔːˈθɒrɪtɪ|noun|the power or right to give orders or make decisions|权力，当权者|He has the authority to issue warrants.|2|2|CET4,CET6,TOEFL,IELTS
avenue|ˈævənjuː|noun|a line of approach|大街，途径|They explored every avenue they could think of.|4|4|CET4,TOEFL,IELTS
awkward|ˈɔːkwəd|adj|causing inconvenience|笨拙的，棘手的|They arrived at an awkward time.|4|4|CET4,CET6,TOEFL,IELTS,GRE
baleful|ˈbeɪlfʊl|adj|deadly or sinister|有害的，恶意的|The Florida eagles have a fierce baleful look.|6|6|GRE
balk|bɔːk|noun|the area on a billiard table behind the balkline|障碍，错误|A player with ball in hand must play from the balk.|6|6|TOEFL,GRE
bang|bæŋ|noun|a vigorous blow|重击，突然巨响|He got a bang on the head.|4|4|CET4,CET6,TOEFL,IELTS
bar|bɑː|noun|a room or establishment where alcoholic drinks are served over a counter|条，棒|He drowned his sorrows in whiskey at the bar.|2|2|CET4,TOEFL,IELTS,GRE
bear|beə|verb|endure|忍受|I cannot bear the noise.|3|2|TOEFL,IELTS,Academic
beautiful|ˈbjuːtɪfʊl|adj|very pleasing to see or hear|美丽的|What a beautiful song!|2|2|IELTS
benefit|ˈbenɪfɪt|noun|an advantage|益处|Exercise has a clear benefit.|3|2|CET4,CET6,TOEFL,IELTS,Academic
bill|bɪl|noun|a statute in draft before it becomes law|帐单，清单|They held a public hearing on the bill.|5|5|CET4,TOEFL,IELTS
blessing|ˈblesɪŋ|noun|the formal act of approving|祝福|He gave the project his blessing.|4|4|TOEFL
bloom|bluːm|noun|the organic process of bearing flowers|花，开花|You will stop all bloom if you let the flowers go to seed.|5|5|CET4,CET6,TOEFL,IELTS
board|bɔːd|noun|a committee having supervisory powers|木板，甲板|The board has seven members.|2|1|CET4,CET6,TOEFL,IELTS
book|bʊk|noun|a written work in print or digital form|书籍|I borrowed a book.|1|1|IELTS
boon|buːn|noun|a desirable state|恩惠|A spanking breeze is a boon to sailors.|6|6|TOEFL,GRE
bosom|ˈbʊzəm|noun|the chest considered as the place where secret thoughts are kept|胸部，胸|His bosom was bursting with the secret.|6|6|CET4,CET6
brace|breɪs|noun|a support that steadies or strengthens something else|支柱，曲柄|He wore a brace on his knee.|5|5|CET6,TOEFL,IELTS,GRE
break|breɪk|verb|split into pieces|打破|Be careful not to break the glass.|3|1|IELTS,Academic
breast|brest|noun|the front of the trunk from the neck to the abdomen|胸部，乳房|He beat his breast in anger.|2|2|CET4,CET6
breathe|briːð|verb|draw air into, and expel out of, the lungs|呼吸，生存|I can breathe better when the air is clean.|3|3|CET4,TOEFL
breath|breθ|noun|the process of taking in and expelling air during breathing|呼吸，气息|He took a deep breath and dived into the pool.|2|2|CET4,TOEFL
build|bɪld|verb|make by joining parts|建造|We plan to build a bridge.|3|1|Academic
burden|ˈbɜːdn|noun|a heavy responsibility|负担|The loan became a burden.|3|3|CET4,CET6,TOEFL
business|ˈbɪznɪs|noun|a commercial or industrial enterprise and the people who constitute it|生意，事情|He bought his brother's business.|2|1|CET4,CET6,IELTS
calamity|kəˈlæmɪtɪ|noun|an event resulting in great loss and misfortune|灾难，不幸事件|The whole city was affected by the irremediable calamity.|6|6|IELTS,GRE
call|kɔːl|noun|a telephone connection|呼叫，访问|He placed a phone call to London.|2|1|IELTS
campaign|kæmˈpeɪn|noun|a race between candidates for elective office|战役，运动|I managed his campaign for governor.|2|1|CET4,CET6,TOEFL,IELTS,GRE
carrier|ˈkærɪə|noun|someone whose employment involves carrying something|运送者，邮递员|The bonds were transmitted by carrier.|3|3|CET4,CET6,IELTS
carry|ˈkærɪ|verb|hold and move|携带|Can you carry this bag?|3|1|IELTS,Academic
case|keɪs|noun|an occurrence of something|情形，情况|It was a case of bad judgment.|2|1|IELTS
celebrity|sɪˈlebrtɪ|noun|a widely known person|名声，名人|He was a baseball celebrity.|3|3|TOEFL,GRE
center|ˈsentə|noun|an area that is approximately central within some larger region|中心，中心点|It is in the center of town.|2|1|IELTS
challenge|ˈtʃælɪndʒ|noun|a difficult task|挑战|Climbing the peak was a challenge.|3|2|CET4,CET6,TOEFL,IELTS,Academic
change|tʃeɪndʒ|noun|an event that occurs when something passes from one state or phase to another|变化，找回的零钱|The change was intended to increase sales.|3|1|Academic
channel|ˈtʃænəl|noun|a path over which electrical signals can pass|海峡，航道|A channel is typically what you rent from a telephone company.|3|3|CET4,CET6,TOEFL,IELTS
charge|tʃɑːdʒ|noun|an impetuous rush toward someone or something|指控，费用|The wrestler's charge carried him past his adversary.|2|2|CET4,CET6,TOEFL,IELTS
check|tʃek|noun|a written order directing a bank to pay money|检查，支票|He paid all his bills by check.|2|2|TOEFL,IELTS,GRE
cinema|ˈsɪnəmə|noun|a medium that disseminates moving pictures|电影院，电影|This story would be good cinema.|5|5|IELTS
classify|ˈklæsɪfaɪ|verb|arrange or order by classes or categories|分类，归类|How would you classify these pottery shards--are they prehistoric?|4|4|CET4,CET6,TOEFL,IELTS,GRE
cleaning|ˈkliːnɪŋ|noun|the act of making something clean|清洁，扫除|He gave his shoes a good cleaning.|5|5|IELTS
cleavage|ˈkliːvɪdʒ|noun|the state of being split or cleft|劈开，裂片|There was a cleavage between the liberal and conservative members.|6|6|GRE
cliff|klɪf|noun|a steep high face of rock|悬崖，绝壁|He stood on a high cliff overlooking the town.|4|4|CET4,CET6,TOEFL,IELTS
climate|ˈklaɪmɪt|noun|usual weather in a region|气候|The climate here is mild.|3|3|CET4,TOEFL
clothes|kləʊðz|noun|clothing in general|衣服|He always bought his clothes at the same store.|2|2|IELTS
coherent|kəʊˈhɪərənt|adj|logical and connected|连贯的|She presented a coherent argument.|5|5|CET6,TOEFL,IELTS,GRE,Academic
come|kʌm|verb|move toward the speaker|来|Please come inside.|1|1|IELTS
comfort|ˈkʌmfət|noun|a state of being relaxed and feeling no pain|舒适，安慰|He is a man who enjoys his comfort.|3|3|CET4,CET6
commitment|kəˈmɪtmənt|noun|a firm promise|承诺|We made a commitment to change.|2|2|CET4,CET6,TOEFL,IELTS
communicate|kəˈmjuːnɪkeɪt|verb|transmit information|显露，传达|Please communicate this message to all employees.|3|3|CET4,CET6,TOEFL,GRE
community|kəˈmjuːnɪtɪ|noun|a group of people living in a particular local area|社区，公众|The team is drawn from all parts of the community.|2|1|CET4,CET6,TOEFL,IELTS
company|ˈkʌmpənɪ|noun|an institution created to conduct business|公司，友伴|He started the company in his garage.|2|1|TOEFL,IELTS
comparison|kəmˈpærɪsn|noun|the act of examining resemblances|比较，对照|They made a comparison of noise levels.|3|3|CET4,GRE
compelling|kəmˈpelɪŋ|adj|very convincing|有说服力的|He offered compelling evidence.|4|4|GRE,Academic
compel|kəmˈpel|verb|force somebody to do something|强迫，迫使|We compel all students to fill out this form.|4|4|CET4,CET6,TOEFL,IELTS,GRE
complacency|kəmˈpleɪsənsɪ|noun|the feeling you have when you are satisfied with yourself|满足，自鸣得意|His complacency was absolutely disgusting.|6|6|GRE
complexity|kəmˈpleksɪtɪ|noun|the quality of being intricate and compounded|复杂，复杂性|He enjoyed the complexity of modern computers.|4|4|CET6,TOEFL
complex|kəmˈpleks|noun|a conceptual whole made up of complicated and related parts|综合体，情结|The complex of shopping malls, houses, and roads created a new town.|2|2|CET4,CET6,TOEFL,IELTS
composure|kəmˈpəʊʒə|noun|steadiness of mind under stress|镇静，沉着|He accepted their problems with composure and she with equanimity.|6|6|TOEFL,GRE
comprehensive|ˌkɒmprɪˈhensɪv|adj|covering all main points|全面的|We need a comprehensive review.|3|3|CET4,CET6,TOEFL,GRE,Academic
concept|ˈkɒnsept|noun|a general idea|概念|The concept is simple.|3|2|CET4,CET6,TOEFL,Academic
concession|kənˈseʃən|noun|a contract granting the right to operate a subsidiary business|特许，让步|He got the beer concession at the ball park.|4|4|CET6,TOEFL,IELTS,GRE
concise|kənˈsaɪs|adj|brief and clear|简明的|Keep your answer concise.|6|6|CET6,TOEFL,IELTS,GRE,Academic
conclusion|kənˈkluːʒən|noun|a judgment reached by reasoning|结论|What led you to that conclusion?|3|2|CET4,CET6,IELTS,Academic
condemn|kənˈdem|verb|express strong disapproval of|判刑，责备|We condemn the racism in South Africa.|4|4|CET4,CET6,TOEFL,IELTS,GRE
condole|kənˈdəʊl|verb|express one's sympathetic grief, on the occasion of someone's death|哀悼，慰问|You must condole the widow.|6|6|GRE
confront|kənˈfrʌnt|verb|oppose, as in hostility or a competition|使面对，对抗|You must confront your opponent.|3|3|CET6,TOEFL,IELTS,GRE
confusion|kənˈfjuːʒən|noun|disorder resulting from a failure to behave predictably|混乱，混淆|The army retreated in confusion.|3|3|CET4,CET6,TOEFL,IELTS
connect|kəˈnekt|verb|connect, fasten, or put together two or more pieces|连接，联合|Can you connect the two loudspeakers?|2|2|CET4,CET6,TOEFL
consensus|kənˈsensəs|noun|agreement in the judgment or opinion reached by a group as a whole|合意，一致|The lack of consensus reflected differences in theoretical positions.|3|3|CET6,TOEFL,IELTS,GRE
consequence|ˈkɒnsɪkwəns|noun|a result of an action|后果|Flooding was one consequence of the storm.|3|2|CET4,CET6,TOEFL,IELTS,GRE,Academic
considerable|kənˈsɪdərəbl|adj|large in amount|相当大的|The job takes considerable effort.|3|3|CET4,CET6,TOEFL,IELTS,GRE,Academic
consider|kənˈsɪdŋ|verb|deem to be|考虑，思考|I consider her to be shallow.|2|1|CET4,CET6,TOEFL
consistency|kənˈsɪstənsɪ|noun|the property of holding together and retaining its shape|坚硬性，黏稠度|When the dough has enough consistency it is ready to bake.|4|4|TOEFL,GRE
constitute|kənˈstɪtjʊt|verb|make up|构成|Students constitute half the audience.|3|3|CET6,TOEFL,IELTS,GRE
contact|ˈkɒntækt|noun|close interaction|联系，交际|They kept in daily contact.|2|2|CET4,CET6,TOEFL,IELTS,GRE
context|ˈkɒntekst|noun|surrounding words or circumstances|语境，背景|Read the sentence in context.|3|2|CET6,TOEFL,IELTS,GRE,Academic
contrast|kənˈtræst|noun|a striking difference|对比|The contrast is clear.|3|2|CET4,CET6,TOEFL,IELTS,GRE,Academic
contribute|kənˈtrɪbjuːt|verb|give or add something|贡献|Everyone can contribute ideas.|3|2|CET4,CET6,TOEFL,IELTS,Academic
costume|ˈkɒstjuːm|noun|the attire worn in a play or at a fancy dress ball|装束，服装|He won the prize for best costume.|4|4|CET6,TOEFL,IELTS,GRE
course|kɔːs|noun|education imparted in a series of lessons or meetings|课程，路线|He took a course in basket weaving.|2|1|CET4,CET6,IELTS
crawl|krɔːl|noun|a very slow movement|爬行，匍匐而行|The traffic advanced at a crawl.|4|4|CET4,CET6,TOEFL,IELTS
create|kriːˈeɪt|verb|bring into existence|创造|Trees create shade.|3|1|CET4,CET6,IELTS,Academic
credence|ˈkriːdəns|noun|the mental attitude that something is believable and should be accepted as true|信任，祭器台|He gave credence to the gossip.|6|6|TOEFL,GRE
credit|ˈkredɪt|noun|approval|信用，信任|He was given credit for his work.|2|2|TOEFL,IELTS,GRE
crisis|ˈkraɪsɪs|noun|an unstable situation of extreme danger or difficulty|危机，危险期|They went bankrupt during the economic crisis.|2|2|CET4,CET6,IELTS
criticism|ˈkrɪtɪsɪzm|noun|disapproval expressed by pointing out faults or shortcomings|批评，评论|The senator received severe criticism from his opponent.|3|3|CET4,CET6
crucial|ˈkruːʃəl|adj|extremely important|至关重要的|Timing is crucial.|3|3|CET4,CET6,TOEFL,IELTS,GRE,Academic
crumb|krʌm|noun|a very small quantity of something|碎屑，面包屑|He gave only a crumb of information about his plans.|5|5|IELTS,GRE
current|ˈkʌrənt|noun|a flow of electricity through a conductor|涌流，趋势|The current was measured in amperes.|2|1|CET4,CET6,TOEFL,IELTS
cycle|ˈsaɪkl|noun|a repeating series of events|周期|The cycle begins again each spring.|3|3|CET4,CET6,IELTS
damn|dæm|noun|something of little value|一点，诅咒|His promise is not worth a damn.|4|4|CET6,GRE
dash|dæʃ|noun|distinctive and stylish elegance|冲撞，破折号|He wooed her with the confident dash of a cavalry officer.|5|5|CET4,CET6,IELTS
data|ˈdeɪtə|noun|facts collected for study|数据|We collected data on rainfall.|3|1|CET4,IELTS,Academic
date|deɪt|noun|the specified day of the month|日期，约会|What is the date today?|2|2|TOEFL,IELTS
day|deɪ|noun|time for Earth to make a complete rotation on its axis|天，日子|They put on two performances every day.|2|1|IELTS
deal|diːl|noun|a particular instance of buying or selling|交易，协定|It was a package deal.|2|1|CET4,CET6,TOEFL
decision|dɪˈsɪʒən|noun|the act of making up your mind about something|决定，决心|The burden of decision was his.|2|1|CET4,CET6,IELTS
default|dɪˈfɔːlt|noun|loss due to not showing up|违约，不履行责任|He lost the game by default.|5|5|CET6,TOEFL,IELTS,GRE
define|dɪˈfaɪn|verb|explain the meaning of|定义|How do you define success?|3|2|CET4,CET6,Academic
degree|dɪˈgriː|noun|a position on a scale of intensity or amount or quality|程度，度数|It is all a matter of degree.|2|2|CET4,CET6,IELTS
demonstrate|ˈdemənstreɪt|verb|show clearly|证明，演示|Let me demonstrate the technique.|3|2|CET4,CET6,TOEFL,IELTS,GRE,Academic
deplore|dɪˈplɔː|verb|express strong disapproval of|悲悼，哀叹|We deplore the government's treatment of political prisoners.|6|6|TOEFL,IELTS,GRE
depth|depθ|noun|distance below the surface|深度|We measured the depth of the lake.|3|3|CET4,CET6,IELTS
derive|dɪˈraɪv|verb|obtain from a source|源自|Many words derive from Latin.|3|3|CET4,CET6,TOEFL,IELTS,Academic
despite|dɪˈspaɪt|preposition|in spite of|尽管|We walked despite the rain.|3|2|CET4,CET6,Academic
determine|dɪˈtɜːmɪn|verb|find out or establish|确定|Tests will determine the cause.|3|2|CET4,CET6,TOEFL,Academic
device|dɪˈvaɪs|noun|an instrumentality invented for a particular purpose|装置，设计|The device is small enough to wear on your wrist.|2|2|CET4,CET6,TOEFL
dialect|ˈdaɪəlekt|noun|a regional form of a language|方言|My grandparents speak the local dialect.|6|6|CET4,CET6,TOEFL,IELTS,GRE
dictionary|ˈdɪkʃənərɪ|noun|a reference work explaining words|词典|Check the spelling in a dictionary.|5|5|Academic
different|ˈdɪfərənt|adj|not the same|不同的|We chose different routes.|2|1|IELTS
difficult|ˈdɪfɪkəlt|adj|hard to do|困难的|It was a difficult decision.|3|1|IELTS,Academic
dinner|ˈdɪnə|noun|the main meal of the day served in the evening or at midday|晚餐，正餐|On Sundays they had a large dinner when they returned from church.|2|2|IELTS
direction|dɪˈrekʃən|noun|a line leading to a place or point|方向，指导|He looked the other direction.|2|2|CET4,CET6
discover|dɪsˈkʌvə|verb|find for the first time|发现|We hope to discover new species.|3|2|CET4,CET6,Academic
discredit|dɪsˈkredɪt|noun|the state of being held in low esteem|无信用，丢脸|Your actions will bring discredit to your name.|5|5|GRE
disservice|dɪsˈsɜːvɪs|noun|an act intended to help that turns out badly|伤害，帮倒忙的行为|He did them a disservice.|6|6|CET6
distinguish|dɪsˈtɪŋgwɪʃ|verb|mark as different|区别，辨别|We distinguish several kinds of maple.|3|3|CET4,CET6,TOEFL,IELTS
distraction|dɪsˈtrækʃən|noun|mental turmoil|娱乐，分心的事物|He drives me to distraction.|5|5|IELTS
distress|dɪˈstres|noun|psychological suffering|苦恼，贫困|The death of his wife caused him great distress.|4|4|CET4,CET6,TOEFL,IELTS,GRE
disturbance|dɪsˈtɜːbəns|noun|activity that is a malfunction, intrusion, or interruption|扰乱，不安|He looked around for the source of the disturbance.|5|5|CET6,TOEFL,IELTS
doggerel|ˈdɒgərəl|noun|a comic verse of irregular measure|打油诗|He had heard some silly doggerel that kept running through his mind.|6|6|GRE
dream|driːm|noun|a series of mental images and emotions occurring during sleep|梦，空想|I had a dream about you last night.|2|2|CET4,CET6
dust|dʌst|noun|fine powdery material such as dry earth or pollen that can be blown about in the air|灰尘，尘埃|The furniture was covered with dust.|3|3|CET4,CET6,IELTS
earshot|ˈɪəʃɒt|noun|the range within which a voice can be heard|听力所及之范围，可听距离|The children were told to stay within earshot.|6|6|GRE
ease|iːz|noun|freedom from difficulty or hardship or effort|安乐，安逸|He rose through the ranks with apparent ease.|3|3|CET4,CET6,IELTS
economize|ɪˈkɒnəmaɪz|verb|use cautiously and frugally|节约，节省|I try to economize my spare time.|6|6|TOEFL
educate|ˈedjʊkeɪt|verb|give an education to|教育，培养|We must educate our youngsters better.|3|3|CET4
effect|ɪˈfekt|noun|a change caused by something|效果，影响|The medicine had little effect.|3|1|CET4,CET6,TOEFL,IELTS,Academic
efficient|ɪˈfɪʃənt|adj|working with little waste|高效的|Trains are an efficient way to travel.|3|3|CET4,CET6,TOEFL,IELTS,Academic
elaborate|ɪˈlæbəreɪt|adj|carefully detailed|精心制作的|They drew up an elaborate plan.|4|4|CET4,CET6,TOEFL,IELTS,GRE,Academic
election|ɪˈlekʃən|noun|a vote to select the winner of a position or political office|选举，当选|The results of the election will be announced tonight.|2|2|CET4,CET6,TOEFL
elegance|ˈelɪgəns|noun|a refined quality of gracefulness and good taste|高雅，典雅|She conveys an aura of elegance and gentility.|5|5|TOEFL
eloquence|ˈeləkwəns|noun|powerful and effective language|口才，雄辩术|His eloquence attracted a large congregation.|6|6|CET6,TOEFL,GRE
eloquent|ˈeləkwənt|adj|expressing ideas clearly and powerfully|有说服力的|She made an eloquent appeal.|5|6|CET6,TOEFL,IELTS,Academic
emerge|ɪˈmɜːdʒ|verb|come into view|出现|We saw a fox emerge from the trees.|3|2|CET4,CET6,TOEFL,IELTS,Academic
emphasis|ˈemfəsɪs|noun|special importance or significance|强调，加强|The red light gave the central figure increased emphasis.|3|3|CET4,CET6,TOEFL
emphasize|ˈemfəsaɪz|verb|give special importance to|强调|Teachers emphasize the value of practice.|3|3|CET4,CET6,TOEFL,IELTS,Academic
empirical|emˈpɪrɪkəl|adj|based on observation or experiment|实证的|The claim lacks empirical evidence.|5|4|CET6,IELTS,GRE,Academic
employment|ɪmˈplɒɪmənt|noun|the state of being employed or having a job|雇用，职业|They are looking for employment.|3|3|CET4,CET6,IELTS
endurance|ɪnˈdjʊərəns|noun|ability to continue despite hardship|耐力|Swimming builds endurance.|5|5|CET6,TOEFL,IELTS
endure|ɪnˈdjʊə|verb|put up with something or somebody unpleasant|忍受，忍耐|The new secretary had to endure a lot of unprofessional remarks.|4|4|CET4,CET6,TOEFL,GRE
enemy|ˈenɪmɪ|noun|an opposing military force|敌人，仇敌|The enemy attacked at dawn.|2|2|CET4
enhance|ɪnˈhæns|verb|improve the quality of|提升|Herbs enhance the flavor.|3|3|CET4,CET6,TOEFL,IELTS,GRE,Academic
enlighten|ɪnˈlaɪtn|verb|make understand|教育，启发|Can you enlighten me--I don't understand this proposal.|6|6|CET6,TOEFL,IELTS,GRE
ensure|ɪnˈʃʊə|verb|make certain of|确定，保证|This nest egg will ensure a nice retirement for us.|2|2|CET4,CET6,GRE
environment|ɪnˈvaɪrənmənt|noun|surrounding conditions|环境|Children need a safe environment.|3|2|CET4,CET6,IELTS,Academic
ephemeral|ɪˈfemərəl|adj|lasting a very short time|短暂的|Online fame can be ephemeral.|6|6|TOEFL,IELTS,GRE,Academic
escape|ɪˈskeɪp|noun|the act of escaping physically|逃亡，避难设备|He made his escape from the mental hospital.|3|3|CET4,CET6,TOEFL
escapism|ɪsˈkeɪpɪzəm|noun|an inclination to retreat from unpleasant realities through diversion or fantasy|逃避现实，逃避主义|His alcohol problem was a form of escapism.|6|6|GRE
establishment|ɪˈstæblɪʃmənt|noun|the act of forming or establishing something|确立，制定|It was the establishment of his reputation.|3|3|CET4,CET6
establish|ɪˈstæblɪʃ|verb|set up|建立|They helped establish a school.|3|2|CET4,CET6,IELTS,Academic
evaluate|ɪˈvæljʊeɪt|verb|judge quality or value|评价|We evaluate each proposal.|3|3|CET4,CET6,TOEFL,IELTS,Academic
evidence|ˈevɪdəns|noun|facts supporting a conclusion|证据|There is little evidence of theft.|3|1|CET4,CET6,TOEFL,IELTS,Academic
exacerbate|ekˈsæsəbeɪt|verb|make worse|加剧|Delays exacerbate the problem.|6|5|IELTS,GRE,Academic
example|ɪgˈzæmpl|noun|a case that illustrates an idea|例子|Can you give an example?|2|2|IELTS
exception|ɪkˈsepʃən|noun|a deliberate act of omission|例外，除外|With the exception of the children, everyone was told the news.|3|3|CET4,CET6,TOEFL,IELTS
excuse|ɪkˈskjuːz|verb|accept an excuse for|原谅，申辩|Please excuse my dirty hands.|3|3|TOEFL,IELTS
exercise|ˈeksəsaɪz|noun|the activity of exerting your muscles in various ways to keep fit|行使，执行|The doctor recommended regular exercise.|2|2|IELTS
explore|ɪkˈsplɔː|verb|investigate closely|探索|We explore three possible causes.|3|2|CET4,CET6,TOEFL,IELTS,Academic
extravagance|ɪkˈstrævəgəns|noun|the quality of exceeding the appropriate limits of decorum or probability or truth|奢侈，浪费|We were surprised by the extravagance of his description.|6|6|GRE
extricate|ˈekstrɪkeɪt|verb|release from entanglement of difficulty|使解脱，救出|I cannot extricate myself from this task.|6|6|TOEFL,GRE
face|feɪs|noun|the front of the human head from the forehead to the chin and ear to ear|脸，面容|He washed his face.|2|1|TOEFL,IELTS
facilitate|fəˈsɪlɪteɪt|verb|make easier|促进|Pictures facilitate learning.|4|4|CET6,TOEFL,IELTS,GRE,Academic
failure|ˈfeɪljə|noun|lack of success|失败|We learned from our failure.|2|2|CET4,IELTS
faith|feɪθ|noun|a strong belief in a supernatural power or powers that control human destiny|信心，信任|He lost his faith but not his morality.|2|2|CET4,CET6,TOEFL,IELTS
familiar|fəˈmɪljə|adj|well known to you|熟悉的|Her voice sounded familiar.|3|2|CET4,CET6,IELTS,Academic
family|ˈfæməlɪ|noun|a social unit living together|家庭，家人|He moved his family to Virginia.|2|1|IELTS
feat|fiːt|noun|a notable achievement|壮举，功绩|He performed a great feat.|5|5|TOEFL,IELTS,GRE
feeling|ˈfiːlɪŋ|noun|the experiencing of affective and emotional states|摸，触觉|She had a feeling of euphoria.|2|2|CET4
fellowship|ˈfeləʊʃɪp|noun|an association of people who share common beliefs or activities|伙伴关系，共同参与|The church welcomed new members into its fellowship.|5|5|CET6,IELTS
fend|fend|verb|try to manage without help|击退，保护|The youngsters had to fend for themselves after their parents died.|5|5|IELTS
ferment|ˈfɜːment|noun|a state of agitation or turbulent change or development|酵素，发酵|The political ferment produced new leadership.|6|6|TOEFL,GRE
fertilize|ˈfɜːtɪlaɪz|verb|provide with fertilizers or add nutrients to|施肥，使丰饶|We should fertilize soil if we want to grow healthy plants.|6|6|TOEFL,GRE
field|fiːld|noun|a piece of land cleared of trees and usually enclosed|领域，田地|He planted a field of wheat.|2|1|IELTS
find|faɪnd|verb|locate|找到|Where can I find water?|1|1|
fitness|ˈfɪtnɪs|noun|the quality of being suitable|适合，合宜|They had to prove their fitness for the position.|3|3|CET6,TOEFL,IELTS
flagging|ˈflægɪŋ|noun|flagstones collectively|铺砌石板，铺石材料|There was a pile of flagging waiting to be laid in place.|6|6|GRE
flair|fleə|noun|a natural talent|鉴别力，才能|He has a flair for mathematics.|6|6|TOEFL,GRE
flank|flæŋk|noun|the side of military or naval formation|侧面，侧腹|They attacked the enemy's right flank.|5|5|CET6,IELTS
flaw|flɔː|noun|an imperfection in an object or machine|缺点，裂纹|A flaw caused the crystal to shatter.|4|4|CET6,TOEFL,IELTS,GRE
foam|fəʊm|noun|a mass of small bubbles formed in or on a liquid|泡沫，水沫|The beer had a thick head of foam.|5|5|CET6,TOEFL,IELTS
focus|ˈfəʊkəs|verb|direct attention|集中注意力|Focus on the main idea.|3|1|CET4,CET6,TOEFL,IELTS,Academic
foil|fɒɪl|noun|a piece of thin and flexible sheet metal|箔，烘托|The photographic film was wrapped in foil.|5|5|CET6,TOEFL,IELTS,GRE
follow|ˈfɒləʊ|verb|to travel behind, go after, come after|跟随，沿行|Please follow the guide through the museum.|2|1|CET4,CET6
forager|ˈfɒrɪdʒə|noun|someone who hunts for food and provisions|粮秣征收员，抢劫者|In Japan a fungus forager can earn a good living.|6|6|GRE
forbid|fəˈbɪd|verb|command against|禁止，不准|I forbid you to call me late at night.|4|4|CET4,CET6,TOEFL,GRE
force|fɔːs|noun|a powerful effect or influence|力量，武力|The force of his eloquence easily persuaded them.|2|1|CET4,CET6
forefront|ˈfɔːfrʌnt|noun|the part in the front or nearest the viewer|最前部，最前线|He was in the forefront.|5|5|TOEFL
forgive|fəˈgɪv|verb|stop blaming or grant forgiveness|原谅，宽恕|She cannot forgive him for forgetting her birthday.|4|4|CET4,CET6,IELTS
foundation|faʊnˈdeɪʃən|noun|the basis on which something is grounded|基础，根据|There is little foundation for his objections.|3|3|CET4,CET6
fragment|ˈfrægmənt|noun|a small broken piece|碎片|I found a fragment of pottery.|4|4|CET4,CET6,TOEFL,IELTS,GRE
frisk|frɪsk|noun|the act of searching someone for concealed weapons or illegal drugs|乱跳，欢闹|He gave the suspect a quick frisk.|6|6|GRE
fundamental|ˌfʌndəˈmentəl|adj|forming the basis of something|基础的|Trust is fundamental to friendship.|3|3|CET4,CET6,TOEFL,IELTS,GRE,Academic
furniture|ˈfənɪtʃə|noun|furnishings that make a room or other area ready for occupancy|家具，帆具|They had too much furniture for the small apartment.|3|3|CET4,CET6,TOEFL,IELTS
gain|geɪn|noun|a quantity that is added|增益，获得|They recorded the cattle's gain in weight over a period of weeks.|2|2|CET4,CET6
ghost|gəʊst|noun|a mental representation of some haunting experience|鬼，灵魂|He looked like he had seen a ghost.|3|3|CET4
give|gɪv|verb|hand to someone|给|Please give me a minute.|1|1|IELTS
gloom|gluːm|noun|a state of partial or total darkness|忧郁，暗处|He struck a match to dispel the gloom.|5|5|TOEFL,GRE
glory|ˈglɔːrɪ|noun|a state of high honor|光荣，荣耀|He valued glory above life itself.|4|4|CET4,CET6
good|gʊd|adj|of high quality|好的|This is a good book.|1|1|IELTS
grandeur|ˈgrændʒə|noun|the quality of being magnificent or splendid or grand|庄严，伟大|An imaginative mix of old-fashioned grandeur and colorful art.|6|6|TOEFL,GRE
grasp|græsp|noun|understanding of the nature or meaning or quality or magnitude of something|把握，抓紧|He has a good grasp of accounting practices.|4|4|CET4,CET6,TOEFL
gratitude|ˈgrætɪtjuːd|noun|a feeling of thankfulness and appreciation|感激之情|He was overwhelmed with gratitude for their help.|5|5|CET4,CET6,TOEFL,IELTS,GRE
grave|greɪv|noun|death of a person|墓穴，坟墓|He went to his grave without forgiving me.|3|3|CET4,CET6,IELTS,GRE
gripe|graɪp|noun|informal terms for objecting|紧握，柄|I have a gripe about the service here.|6|6|GRE
grip|grɪp|noun|the act of grasping|紧握，柄|He has a strong grip for an old man.|4|4|CET4,CET6,TOEFL,IELTS
grocery|ˈgrəʊsərɪ|noun|a marketplace where groceries are sold|食品杂货店，食品杂货业|The grocery store included a meat market.|3|3|CET4,CET6
ground|graʊnd|noun|the solid part of the earth's surface|土地，战场|He dropped the logs on the ground.|2|1|IELTS
gust|gʌst|noun|a strong current of air|突然一阵，趣味|The tree was bent almost double by the gust.|6|6|CET6,TOEFL,IELTS,GRE
hall|hɔːl|noun|an interior passage or corridor onto which rooms open|门厅，走廊|The elevators were at the end of the hall.|3|3|CET4,CET6,TOEFL,IELTS
handle|hændl|noun|the appendage to an object that is designed to be held in order to use or move it|柄，把手|He grabbed the hammer by the handle.|2|2|CET4,CET6,TOEFL,GRE
handwriting|ˈhændraɪtɪŋ|noun|something written by hand|笔迹|She recognized his handwriting.|5|5|CET4,CET6
hang|hæŋ|noun|a special way of doing something|悬挂，诀窍|He couldn't get the hang of it.|2|2|CET4,CET6,TOEFL,IELTS
happy|ˈhæpɪ|adj|feeling pleasure|快乐的|I am happy to help.|1|2|
harry|ˈhærɪ|verb|annoy continually or chronically|掠夺，使苦恼|He is known to harry his staff when he is overworked.|6|6|TOEFL,GRE
haul|hɔːl|noun|the act of drawing or hauling something|用力拖拉，拖运|The haul up the hill went very slowly.|4|4|CET6,TOEFL,IELTS
heading|ˈhedɪŋ|noun|a line of text serving to indicate what the passage below it is about|标题，起始字|The heading seemed to have little to do with the text.|5|5|CET4,CET6,IELTS
heart|hɑːt|noun|the locus of feelings and intuitions|心，心脏|In your heart you know it is true.|2|1|IELTS
hegemony|hiːˈdʒemənɪ|noun|the dominance or leadership of one social group or nation over others|霸权，领导权|To say they have priority is not to say they have complete hegemony.|6|6|GRE
hello|həˈləʊ|interjection|a greeting|你好|She waved and said hello.|1|3|
hike|haɪk|noun|a long walk usually for exercise or pleasure|徒步旅行，远足|She enjoys a hike in her spare time.|4|4|CET6,TOEFL,IELTS,GRE
history|ˈhɪstərɪ|noun|the study of the past|历史|She teaches history.|2|1|CET4,CET6,IELTS
hold|həʊld|noun|the act of grasping|把握，把持力|She kept a firm hold on the railing.|2|1|IELTS,GRE
holiday|ˈhɒlədɪ|noun|leisure time away from work devoted to rest or pleasure|假日，假期|We took a short holiday in Puerto Rico.|3|3|IELTS
household|ˈhaʊshəʊld|noun|a social unit living together|一家人，家庭|It was a good Christian household.|3|3|CET4,CET6,TOEFL
house|haʊs|noun|a dwelling that serves as living quarters for one or more families|房子，住宅|He has a house on Cape Cod.|2|1|TOEFL,IELTS
howl|haʊl|noun|a long loud emotional utterance|嗥叫，吠声|He gave a howl of pain.|5|5|CET6,TOEFL,IELTS
hum|hʌm|noun|the state of being or appearing to be actively engaged in an activity|嗡嗡声，哼声|There is a constant hum of military preparation.|5|5|CET6,IELTS
identify|aɪˈdentɪfaɪ|verb|recognize or name|识别|Can you identify this bird?|3|2|CET4,CET6,TOEFL,IELTS,Academic
identity|aɪˈdentɪtɪ|noun|the distinct personality of an individual regarded as a persisting entity|身份，相同|You can lose your identity when you join the army.|2|2|CET4,TOEFL,IELTS
impact|ˈɪmpækt|noun|a strong effect|影响|The law had a lasting impact.|3|2|CET4,CET6,TOEFL,IELTS,GRE,Academic
impeach|ɪmˈpiːtʃ|verb|challenge the honesty or veracity of|控告，怀疑|The lawyers tried to impeach the credibility of the witnesses.|6|6|TOEFL,GRE
implement|ˈɪmplɪmənt|verb|put into practice|实施|We will implement the plan.|3|3|CET4,CET6,TOEFL,IELTS,GRE,Academic
imply|ɪmˈplaɪ|verb|suggest indirectly|暗示|Silence does not imply consent.|3|3|CET4,CET6,TOEFL,Academic
importance|ɪmˈpɔːtəns|noun|the quality of being important and worthy of note|重要，重要性|The importance of a well-balanced diet.|2|2|CET4,CET6
important|ɪmˈpɔːtənt|adj|of great value or significance|重要的|Sleep is important for health.|2|1|IELTS
impression|ɪmˈpreʃən|noun|a vague idea in which some confidence is placed|印象，意念|His impression of her was favorable.|3|3|CET4,CET6,GRE
improve|ɪmˈpruːv|verb|make better|改善|Reading can improve your vocabulary.|3|2|CET4,CET6,Academic
include|ɪnˈkluːd|verb|contain as a part|包括|Prices include tax.|3|1|CET4,CET6,Academic
indicate|ˈɪndɪkeɪt|verb|show or suggest|表明|Dark clouds indicate rain.|3|2|CET4,CET6,TOEFL,GRE,Academic
indigence|ˈɪndɪdʒəns|noun|a state of extreme poverty or destitution|贫乏，穷困的人们|Their indigence appalled him.|6|6|GRE
individual|ˌɪndɪˈvɪdʒʊəl|noun|a single person|个人|Each individual has a choice.|3|2|CET4,CET6,IELTS,GRE,Academic
induction|ɪnˈdʌkʃən|noun|a formal entry into an organization or position or office|归纳法，感应|He was ordered to report for induction into the army.|6|6|CET6,GRE
induct|ɪnˈdʌkt|verb|place ceremoniously or formally in an office or position|引导，使入门|There was a ceremony to induct the president of the Academy.|6|6|GRE
inertia|ɪˈnɜːʃə|noun|a disposition to remain inactive or inert|惯性，惰性|He had to overcome his inertia and get back to work.|6|6|CET6,IELTS,GRE
inevitable|ɪnˈevɪtəbl|adj|impossible to avoid|不可避免的|Some delay was inevitable.|4|4|CET4,CET6,TOEFL,IELTS,Academic
infer|ɪnˈfɜː|verb|reach a conclusion from evidence|推断|What can we infer from this?|5|5|CET4,CET6,TOEFL,GRE,Academic
inflation|ɪnˈfleɪʃən|noun|a general rise in prices|通货膨胀|High inflation reduces purchasing power.|3|3|CET6,TOEFL,IELTS
information|ˌɪnfəˈmeɪʃən|noun|facts about something|信息|Ask the guide for information.|3|1|IELTS,Academic
inkling|ˈɪŋklɪŋ|noun|a slight suggestion or vague understanding|暗示，微微觉得|He had no inkling what was about to happen.|6|6|TOEFL,GRE
innovation|ˌɪnəʊˈveɪʃən|noun|a new idea or method|创新|Competition encourages innovation.|4|4|CET6,TOEFL,IELTS,GRE,Academic
insight|ˈɪnsaɪt|noun|a deep understanding|洞察|The letters offer insight into her life.|3|3|CET4,CET6,TOEFL,IELTS,Academic
inspection|ɪnˈspekʃən|noun|a formal or official examination|检验，检查|We had to wait for the inspection before we could use the elevator.|4|4|CET4,CET6,TOEFL,IELTS,GRE
inspect|ɪnˈspekt|verb|look over carefully|检查，检阅|Please inspect your father's will carefully.|4|4|CET4,CET6,TOEFL
integrity|ɪnˈtegrɪtɪ|noun|an undivided or unbroken completeness or totality with nothing wanting|正直，廉正|The integrity of the nervous system is required for normal development.|3|3|CET6,TOEFL,IELTS,GRE
intellect|ˈɪntəlekt|noun|knowledge and intellectual ability|智力，出众的才华|He has a keen intellect.|5|5|CET6,TOEFL,IELTS,GRE
intent|ɪnˈtent|noun|an anticipated outcome that is intended or that guides your planned actions|意图，含义|His intent was to provide a new translation.|4|4|CET6,TOEFL,IELTS,GRE
interest|ˈɪntrɪst|noun|a desire to know more|兴趣|She showed an interest in music.|2|1|CET4,CET6,TOEFL,IELTS
interpret|ɪnˈtɜːprɪt|verb|explain the meaning of|解释|How do you interpret these results?|3|3|CET4,CET6,TOEFL,IELTS,Academic
issue|ˈɪsjʊ|noun|a subject for discussion|议题|We discussed the issue of housing.|3|1|CET4,CET6,TOEFL,IELTS,GRE,Academic
jack|dʒæk|noun|a small worthless amount|插座，千斤顶|You don't know jack.|6|6|CET6
jog|dʒɒg|noun|a sharp change in direction|轻推，轻撞|There was a jog in the road.|5|5|CET6,TOEFL,IELTS,GRE
joke|dʒəʊk|noun|a humorous anecdote or remark intended to provoke laughter|笑话，玩笑|He told a very funny joke.|3|3|CET4
jolt|dʒəʊlt|noun|a sudden jarring impact|震摇，摇动|The door closed with a jolt.|6|6|TOEFL,IELTS,GRE
kick|kɪk|noun|the act of delivering a blow with the foot|踢，反冲|He gave the ball a powerful kick.|3|3|CET4,CET6
knack|næk|noun|a special way of doing something|熟练技术，巧妙手法|He had a special knack for getting into trouble.|6|6|GRE
kneel|niːl|verb|rest one's weight on one's knees|跪下|In church you have to kneel during parts of the service.|4|4|CET4,CET6
knot|nɒt|noun|a tight cluster of people or things|结，群|A small knot of women listened to his sermon.|4|4|CET4,CET6,IELTS
knowledge|ˈnɒlɪdʒ|noun|understanding gained through experience or study|知识|She has a deep knowledge of art.|3|2|CET4,CET6,IELTS,Academic
label|ˈleɪbl|noun|a brief description given for purposes of identification|标签，称号|The label modern is applied to many different kinds of architecture.|3|3|CET4,CET6,TOEFL
lack|læk|noun|the state of needing something that is absent or unavailable|缺乏，无|There is a serious lack of insight into the problem.|2|2|CET4,IELTS
lady|ˈleɪdɪ|noun|a polite name for any woman|淑女，夫人|A nice lady at the library helped me.|2|2|CET4
landmark|ˈlændmɑːk|noun|the position of a prominent or well-known object in a particular landscape|陆标，划时代的事|The church steeple provided a convenient landmark.|4|4|TOEFL,GRE
land|lænd|noun|the land on which real estate is located|陆地，地面|He built the house on land leased from the city.|2|1|TOEFL,IELTS
language|ˈlæŋgwɪdʒ|noun|a systematic means of communicating by the use of sounds or conventional symbols|语言，文字|The language introduced is standard throughout the text.|1|2|IELTS
lap|læp|noun|the upper side of the thighs of a seated person|膝盖，舔|He picked up the little girl and plopped her down in his lap.|3|3|CET4,CET6,IELTS,GRE
leadership|ˈliːdəʃɪp|noun|the activity of leading|领导能力，领导阶层|His leadership inspired the team.|2|2|CET4,CET6,TOEFL
learn|lɜːn|verb|gain knowledge or skill|学习|I want to learn English.|1|1|IELTS
least|liːst|noun|something that is of no importance|最少，最小|It is the least I can do.|2|1|CET4,CET6,IELTS
lecture|ˈlektʃə|noun|a speech that is open to the public|演讲，谴责|He attended a lecture on telecommunications.|4|4|CET4,CET6,IELTS
leisure|ˈliːʒə|noun|time available for ease and relaxation|空闲，闲暇|His job left him little leisure.|5|5|CET4,CET6,TOEFL,IELTS
level|ˈlevl|noun|a position on a scale of intensity or amount or quality|水平，水准|A high level of care is required.|2|1|CET4,CET6,IELTS
library|ˈlaɪbrərɪ|noun|a room where books are kept|图书馆，藏书|They had brandy in the library.|3|3|IELTS
light|laɪt|noun|what makes things visible|光|The room filled with light.|3|1|IELTS,Academic
line|laɪn|noun|a formation of people or things one beside another|列，线|The line of soldiers advanced with their bayonets fixed.|2|1|CET4,CET6,IELTS
livelihood|ˈlaɪvlɪhʊd|noun|the financial means whereby one lives|生计，营生|He could no longer earn his own livelihood.|5|5|TOEFL
loathe|ləʊð|verb|find repugnant|厌恶，憎恶|I loathe that man.|6|6|TOEFL,GRE
locality|ləʊˈkælɪtɪ|noun|a surrounding or nearby region|地方，所在|It is a rugged locality.|6|6|CET6,TOEFL,IELTS
logjam|ˈlɒgdʒæm|noun|any stoppage attributable to unusual activity|拥挤，行不通|The legislation ran into a logjam.|6|6|GRE
look|lʊk|verb|direct your eyes|看|Look at the sky.|1|1|
loss|lɒs|noun|something that is lost|损失，遗失|The car was a total loss.|2|2|CET4,CET6,IELTS
lottery|ˈlɒtərɪ|noun|something that is regarded as a chance event|奖券，彩票|The election was just a lottery to them.|5|5|TOEFL,IELTS,GRE
love|lʌv|verb|feel deep affection for|爱|I love my family.|1|1|
maintain|meɪnˈteɪn|verb|keep in good condition|维护|We maintain the roads.|3|2|CET4,CET6,TOEFL,IELTS,Academic
malpractice|mælˈpræktɪs|noun|professional wrongdoing that results in injury or damage|不当治疗，不端行为|The widow sued his surgeon for malpractice.|5|5|CET6,GRE
management|ˈmænɪdʒmənt|noun|the act of managing something|经营，支配|He was given overall management of the program.|2|2|CET4,CET6,IELTS
melt|melt|noun|the process whereby heat changes something from a solid to a liquid|熔化，熔化物|The power failure caused a refrigerator melt that was a disaster.|3|3|CET4,CET6
membership|ˈmembəʃɪp|noun|the body of members of an organization or group|会员的资格，全体会员|They polled their membership.|3|3|CET6,IELTS
mention|ˈmenʃən|noun|a remark that calls attention to something or someone|提到，言及|She made frequent mention of her promotion.|2|2|TOEFL
mess|mes|noun|a state of confusion and disorderliness|食堂，伙食|The house was a mess.|3|3|CET4,CET6,IELTS
method|ˈmeθəd|noun|a way of doing something|方法|This method saves time.|3|2|CET4,CET6,IELTS,Academic
meticulous|məˈtɪkjʊləs|adj|extremely careful about detail|一丝不苟的|She kept meticulous records.|5|6|TOEFL,IELTS,GRE,Academic
misery|ˈmɪzərɪ|noun|a state of ill-being due to affliction or misfortune|痛苦，悲惨|The misery and wretchedness of those slums is intolerable.|5|5|CET6,TOEFL,IELTS
mitigate|ˈmɪtɪgeɪt|verb|make less severe|缓解|Trees help mitigate summer heat.|5|5|TOEFL,IELTS,GRE,Academic
mock|mɒk|noun|the act of mocking or ridiculing|嘲笑，戏弄|They made a mock of him.|5|5|CET6,TOEFL,IELTS,GRE
modify|ˈmɒdɪfaɪ|verb|make less severe or harsh or extreme|修正，变更|Please modify this letter to make it more polite.|4|4|CET4,CET6,TOEFL,IELTS,GRE
moment|ˈməʊmənt|noun|a particular point in time|片刻，瞬间|The moment he arrived the party began.|2|1|TOEFL,GRE
monotony|məˈnɒtənɪ|noun|the quality of wearisome constancy, routine, and lack of variety|单调，缺乏变化|He had never grown accustomed to the monotony of his work.|6|6|GRE
morsel|ˈmɔːsl|noun|a small quantity of anything|一口，少量|A morsel of paper was all he needed.|6|6|GRE
mouth|maʊθ|noun|the opening through which food is taken in and vocalizations emerge|嘴，口|He stuffed his mouth with candy.|2|2|TOEFL
muster|ˈmʌstə|noun|a gathering of military personnel for duty|召集，集合|He was thrown in the brig for missing muster.|5|5|IELTS,GRE
mystery|ˈmɪstərɪ|noun|something that baffles understanding and cannot be explained|秘密，神秘|How it got out is a mystery.|3|3|CET4,CET6,TOEFL
nap|næp|noun|a period of time spent sleeping|小睡，稍睡|There wasn't time for a nap.|5|5|CET4,CET6,IELTS
negative|ˈnegətɪv|noun|a reply of denial|否定，否定语|He answered in the negative.|2|2|CET4,CET6,TOEFL,IELTS
neighborhood|ˈneɪbəhʊd|noun|a surrounding or nearby region|附近，邻近|He always blames someone else in the immediate neighborhood.|2|2|CET4
network|ˈnetwɜːk|noun|an interconnected system of things or people|网络，广播网|He owned a network of shops.|2|2|CET4,CET6,IELTS
note|nəʊt|noun|a brief written record|笔记，记录|He made a note of the appointment.|2|2|TOEFL
nothing|ˈnʌθɪŋ|noun|a quantity of no importance|无，不关紧要之事|It looked like nothing I had ever seen before.|2|1|IELTS
notice|ˈnəʊtɪs|noun|an announcement containing information about an event|注意，布告|You didn't give me enough notice.|2|2|CET4,CET6,TOEFL,IELTS
novel|ˈnɒvl|noun|a long fictional story|小说|Her first novel won a prize.|3|2|CET4,CET6,TOEFL,IELTS,Academic
obtain|əbˈteɪn|verb|get|获得|You must obtain permission.|3|2|CET4,CET6,TOEFL,Academic
officer|ˈɒfɪsə|noun|any person in the armed services who holds a position of authority or command|军官，主管|An officer is responsible for the lives of his men.|2|1|CET4,CET6,IELTS
office|ˈɒfɪs|noun|place of business where professional or clerical duties are performed|办公室，部|He rented an office in the new building.|2|1|IELTS
offspring|ˈɔːfsprɪŋ|noun|the immediate descendants of a person|子孙，后代|She was the mother of many offspring.|5|5|CET6,TOEFL,IELTS,GRE
omen|ˈəʊmən|noun|a sign of something about to happen|预兆，前兆|He looked for an omen before going into battle.|6|6|IELTS
opening|ˈəʊpənɪŋ|noun|an open or empty space in or between things|开始，口子|There was a small opening between the trees.|3|3|CET4,CET6,IELTS
opinion|əˈpɪnjən|noun|a personal view|观点|What is your opinion?|2|2|CET4,CET6,TOEFL,IELTS
opportunity|ˌɒpəˈtjuːnɪtɪ|noun|a favorable chance|机会|I had an opportunity to travel.|3|1|CET4,CET6,TOEFL,IELTS,Academic
oration|ɔːˈreɪʃən|noun|an instance of oratory|演说，致辞|He delivered an oration on the decline of family values.|6|6|TOEFL,GRE
organizer|ˈɔːgənaɪzə|noun|a person who brings order and organization to an enterprise|组织者，编制者|She was the organizer of the meeting.|4|4|IELTS
packaging|ˈpækɪdʒɪŋ|noun|the business of packing|包装，包装业|His business is packaging for transport.|5|5|TOEFL
pain|peɪn|noun|a symptom of some physical hurt or disorder|痛苦，疼痛|The patient developed severe pain and distension.|2|2|CET4,CET6
paradigm|ˈpærədaɪm|noun|a model for understanding something|范式|The discovery challenged the old paradigm.|5|4|GRE,Academic
part|pɑːt|noun|something determined in relation to something that includes it|部分，局部|He wanted to feel a part of something bigger than himself.|2|1|CET4,IELTS
pattern|ˈpætən|noun|a perceptual structure|模范，典型|A visual pattern must include not only objects but the spaces between them.|2|2|CET4,CET6,IELTS
pay|peɪ|noun|something that remunerates|薪资，付款|He wasted his pay on drink.|2|1|IELTS
penchant|ˈpɜːŋʃɜːŋ|noun|a strong liking|爱好，嗜好|The Irish have a penchant for blarney.|6|6|TOEFL,GRE
perceive|pəˈsiːv|verb|to become aware of through the senses|感觉，认知|I could perceive the ship coming over the horizon.|3|3|CET4,CET6,TOEFL,IELTS
person|ˈpɜːsn|noun|a human being|人，人身|There was too much for one person to do.|2|1|IELTS
perspective|pəˈspektɪv|noun|a way of seeing something|视角|Travel changed my perspective.|3|2|CET4,CET6,TOEFL,IELTS,GRE,Academic
peruse|pəˈruːz|verb|examine or consider with attention and in detail|熟读，精读|Please peruse this report at your leisure.|6|6|GRE
pervasive|pəˈveɪsɪv|adj|spread throughout|普遍存在的|The smell was pervasive.|5|5|TOEFL,Academic
phenomenon|fɪˈnɒmɪnən|noun|an observable event or fact|现象|Lightning is a natural phenomenon.|3|3|CET4,CET6,TOEFL,IELTS,Academic
physics|ˈfɪzɪks|noun|the science of matter and energy and their interactions|物理学，物理过程|His favorite subject was physics.|3|3|CET4,CET6
pick|pɪk|verb|choose|挑选|Pick a number.|3|1|IELTS,Academic
pinpoint|ˈpɪnpɒɪnt|noun|a very brief moment|极小之物，针尖|They were strangers sharing a pinpoint of time together.|5|5|TOEFL,IELTS,GRE
pittance|ˈpɪtns|noun|an inadequate payment|少量津贴，小额施舍|They work all day for a mere pittance.|6|6|GRE
place|pleɪs|noun|a point located with respect to surface features of some region|地方，地点|This is a nice place for a picnic.|2|1|IELTS
plain|pleɪn|noun|extensive tract of level open land|平原，草原|They emerged from the woods onto a vast open plain.|4|4|CET4,CET6,TOEFL,GRE
planting|ˈplæntɪŋ|noun|the act of fixing firmly in place|种植，栽培|He ordered the planting of policemen outside every doorway.|5|5|IELTS
plan|plæn|noun|a series of steps to be carried out or goals to be accomplished|计划，方案|They drew up a six-step plan.|2|1|IELTS
platform|ˈplætfɔːm|noun|a raised horizontal surface|站台，月台|The speaker mounted the platform.|3|3|CET4,CET6,TOEFL,IELTS
plaza|ˈplɑːzə|noun|a public square with room for pedestrians|广场，市场|They met at Elm Plaza.|5|5|TOEFL,GRE
pleasure|ˈpleʒə|noun|a fundamental feeling that is hard to define but that people desire to experience|快乐，愉快|He was tingling with pleasure.|3|3|TOEFL,IELTS
pledge|pledʒ|noun|a deposit of personal property as security for a debt|诺言，保证|His saxophone was in pledge.|4|4|CET6,TOEFL,IELTS,GRE
plenty|ˈplentɪ|noun|a full supply|充分，很多|There was plenty of food for everyone.|3|3|CET4,CET6
pocketbook|ˈpɒkɪtbʊk|noun|your personal financial means|笔记本，钱袋|That car is too expensive for my pocketbook.|6|6|TOEFL
point|pɒɪnt|noun|a geometric element that has position but no extension|点，小数点|A point is defined by its coordinates.|2|1|CET4,CET6,IELTS
policy|ˈpɒlɪsɪ|noun|a plan of action adopted by an individual or social group|政策，方针|It was a policy of retribution.|2|1|CET4,CET6,IELTS
portion|ˈpɔːʃən|noun|something determined in relation to something that includes it|部分，一份|I read a portion of the manuscript.|3|3|CET4,CET6,TOEFL,IELTS
poster|ˈpəʊstə|noun|a sign posted in a public place as an advertisement|海报，招贴|A poster advertised the coming attractions.|4|4|CET6,TOEFL,IELTS,GRE
potential|pəˈtenʃəl|noun|capacity for future development|潜力|He has great potential.|3|2|CET4,CET6,TOEFL,IELTS,GRE,Academic
practice|ˈpræktɪs|noun|a customary way of operation or behavior|实践，练习|It is their practice to give annual raises.|2|1|IELTS
praise|preɪz|noun|an expression of approval and commendation|赞美，称赞|He always appreciated praise for his work.|4|4|CET4,CET6,TOEFL
precise|prɪˈsaɪs|adj|exact|精确的|Give precise directions.|4|4|CET4,CET6,TOEFL,IELTS,GRE,Academic
preference|ˈprefərəns|noun|a strong liking|偏爱，优先|My own preference is for good literature.|3|3|CET4,CET6,TOEFL,IELTS
principle|ˈprɪnsɪpl|noun|a basic rule|原则|Fairness is our guiding principle.|3|2|CET4,CET6,GRE,Academic
print|prɪnt|noun|the text appearing in a book, newspaper, or other printed publication|打印，版|I want to see it in print.|3|3|CET4
probe|prəʊb|noun|an inquiry into unfamiliar or questionable activities|探索，调查|There was a congressional probe into the scandal.|4|4|CET6,TOEFL,IELTS,GRE
procedure|prəˈsiːdʒə|noun|an established series of steps|程序|We followed the standard procedure.|2|2|CET4,CET6,TOEFL,IELTS
process|ˈprɒses|noun|a series of steps|过程|Learning is a gradual process.|3|1|CET4,CET6,TOEFL,IELTS,Academic
proclivity|prəˈklɪvɪtɪ|noun|a natural inclination|倾向，癖性|He has a proclivity for exaggeration.|6|6|TOEFL
profound|prəˈfaʊnd|adj|very deep or intense|深刻的|The journey had a profound effect.|4|4|CET6,TOEFL,IELTS,GRE,Academic
proofread|ˈpruːfriːd|verb|read for errors|校正，校对|I should proofread my manuscripts.|6|6|TOEFL,GRE
proof|pruːf|noun|any factual evidence that helps to establish the truth of something|证据，证明|If you have any proof for what you say, now is the time to produce it.|3|3|CET4,CET6,TOEFL
protection|prəˈtekʃən|noun|the activity of protecting someone or something|保护，防卫|The witnesses demanded police protection.|2|2|CET4,CET6,TOEFL
protest|prəˈtest|noun|a formal and solemn declaration of objection|抗议，反对|They finished the game under protest to the league president.|3|3|CET4,CET6,TOEFL,IELTS,GRE
provide|prəˈvaɪd|verb|supply|提供|Trees provide shade.|3|1|CET4,CET6,TOEFL,Academic
purchase|ˈpɜːtʃəs|noun|the acquisition of something for payment|购买，购买品|They closed the purchase with a handshake.|3|3|CET4,CET6,TOEFL,GRE
pursuit|pəˈsjuːt|noun|the act of pursuing in an effort to overtake or capture|追踪，追求|The culprit started to run and the cop took off in pursuit.|4|4|CET4,CET6,IELTS
quality|ˈkwɒlətɪ|noun|an essential and distinguishing attribute of something or someone|品质，特性|The quality of mercy is not strained.|2|2|CET4,CET6,TOEFL,IELTS
quarrel|ˈkwɒrəl|noun|an angry dispute|吵架，反目|They had a quarrel.|6|6|CET4,CET6
rage|reɪdʒ|noun|a feeling of intense anger|愤怒，情绪激动|His face turned red with rage.|4|4|CET4,CET6,TOEFL,IELTS,GRE
rap|ræp|noun|a reproach for some lapse or misdeed|轻敲，拍击|It was a bum rap.|4|4|CET6,TOEFL
rate|reɪt|noun|a magnitude or frequency relative to a time unit|比率，率|The rate of change was faster than expected.|2|1|CET4,CET6,IELTS
reading|ˈriːdɪŋ|noun|the cognitive process of understanding a written linguistic message|阅读，知识|His main reading was detective stories.|2|2|CET4,CET6,IELTS
read|riːd|verb|understand written words|阅读|I read a chapter every night.|1|1|
reality|rɪˈælɪtɪ|noun|all of your experiences that determine how things appear to you|实在，事实|For them demons were as much a part of reality as trees were.|2|2|CET4,CET6
rebuke|rɪˈbjuːk|noun|an act or expression of criticism and censure|指责，谴责|He had to take the rebuke with a smile on his face.|6|6|CET6,TOEFL,GRE
reception|rɪˈsepʃən|noun|the manner in which something is greeted|接待，接受|She did not expect the cold reception she received from her superiors.|4|4|CET4,CET6,TOEFL,IELTS
recognize|ˈrekəgnaɪz|verb|know from past experience|认出|I recognize that voice.|3|2|CET4,CET6,TOEFL,Academic
recourse|rɪˈkɔːs|noun|act of turning to for assistance|求援，求助|Have recourse to the courts.|6|6|TOEFL,GRE
regret|rɪˈgret|noun|sadness associated with some wrong done or some disappointment|遗憾，后悔|He wrote a note expressing his regret.|4|4|CET4,CET6
rejection|rɪˈdʒekʃən|noun|the act of rejecting something|拒绝，抛弃|His proposals were met with rejection.|4|4|CET6,TOEFL
relate|rɪˈleɪt|verb|make a logical or causal connection|讲，叙述|I cannot relate these events at all.|2|2|CET4,CET6,GRE
relay|ˈriːleɪ|noun|the act of passing something along from one person or group to another|驿马，替班|The relay was successful.|5|5|CET6,TOEFL,IELTS
relegate|ˈrelɪgeɪt|verb|refer to another person for decision or judgment|驱逐，使降低地位|She likes to relegate difficult questions to her colleagues.|5|5|CET6,GRE
relevant|ˈrelɪvənt|adj|closely connected to the subject|相关的|Keep only relevant details.|3|3|CET4,CET6,TOEFL,IELTS,Academic
reliance|rɪˈlaɪəns|noun|certainty based on past experience|信任，信赖|He wrote the paper with considerable reliance on the work of other scientists.|5|5|CET4,CET6,TOEFL,GRE
relief|rɪˈliːf|noun|the feeling that comes when something burdensome is removed or reduced|减轻，解除|As he heard the news he was suddenly flooded with relief.|3|3|CET4,CET6,TOEFL,IELTS
relieve|rɪˈliːv|verb|provide physical relief, as from pain|减轻，救济|This pill will relieve your headaches.|4|4|CET4,CET6,TOEFL
remainder|rɪˈmeɪndə|noun|something left after other parts have been taken away|剩余物，其他人|There was no remainder.|5|5|CET6,TOEFL,GRE
remains|rɪˈmeɪns|noun|any object that is left unused or still extant|剩余物，废墟|I threw out the remains of my dinner.|4|4|CET4,CET6,GRE
removal|rɪˈmuːvl|noun|the act of removing|移动，移居|He had surgery for the removal of a malignancy.|4|4|CET4,CET6,IELTS
require|rɪˈkwaɪə|verb|need|需要|Plants require sunlight.|3|1|CET4,CET6,Academic
research|rɪˈsɜːtʃ|noun|systematic study|研究|Her research focuses on sleep.|3|1|CET4,CET6,IELTS,Academic
resilience|rɪˈzɪlɪəns|noun|ability to recover from difficulty|恢复力|The team showed great resilience.|5|6|IELTS,GRE
resilient|rɪˈzɪlɪənt|adj|able to recover quickly|有韧性的|Children can be remarkably resilient.|5|6|GRE,Academic
resistance|rɪˈzɪstəns|noun|the action of opposing something that you disapprove or disagree with|抵抗力，反抗|He encountered a general feeling of resistance from many citizens.|3|3|CET4,CET6,TOEFL,IELTS
response|rɪˈspɒns|noun|a result|反应，回答|This situation developed in response to events in Africa.|2|2|CET4,CET6,IELTS,GRE
result|rɪˈzʌlt|noun|an outcome|结果|We waited for the result.|3|1|CET4,CET6,IELTS,Academic
return|rɪˈtɜːn|noun|document giving the tax collector information about the taxpayer's tax liability|回来，返回|His gross income was enough that he had to file a tax return.|2|1|IELTS
reverse|rɪˈvɜːs|noun|a relation of direct opposition|相反，背面|We thought Sue was older than Bill but just the reverse was true.|3|3|CET4,CET6,TOEFL,IELTS,GRE
rhythm|ˈrɪðəm|noun|the basic rhythmic unit in a piece of music|旋律，节奏|The piece has a fast rhythm.|3|3|CET4,CET6,TOEFL,IELTS
ring|rɪŋ|noun|a characteristic sound|环，环形物|It has the ring of sincerity.|2|2|TOEFL
rock|rɒk|noun|a lump or mass of hard consolidated mineral matter|岩石，岩礁|He threw a rock at me.|2|2|CET4,CET6,IELTS
rotation|rəʊˈteɪʃən|noun|the act of rotating as if on an axis|旋转，循环|The rotation of the dancer kept time with the music.|4|4|CET4,CET6,TOEFL
ruin|rʊɪn|noun|an irrecoverable state of devastation and destruction|毁灭，推翻|You have brought ruin on this entire family.|4|4|CET4,CET6,TOEFL
rule|ruːl|noun|a principle or condition that customarily governs behavior|规则，统治|It was his rule to take a walk before breakfast.|2|1|CET4,CET6,TOEFL,IELTS
run|rʌn|verb|move quickly on foot|跑|I run every morning.|1|1|
sale|seɪl|noun|a particular instance of selling|出售，卖|He has just made his first sale.|3|3|CET4,CET6,TOEFL,IELTS
sarcasm|ˈsɑːkæzm|noun|witty language used to convey insults or scorn|挖苦，讽刺|He used sarcasm to upset his opponent.|6|6|TOEFL,IELTS
scene|siːn|noun|the place where some action occurs|场，情景|The police returned to the scene of the crime.|2|2|CET4,CET6,TOEFL
science|ˈsaɪəns|noun|systematic study of the natural world|科学|She teaches science at school.|2|2|IELTS
scrape|skreɪp|noun|a harsh noise made by scraping|刮，擦|The scrape of violin bows distracted her.|4|4|CET4,CET6,TOEFL,IELTS,GRE
season|ˈsiːzn|noun|a period of the year marked by special events or activities in some field|季节，时节|She always looked forward to the avocado season.|2|1|TOEFL,IELTS
security|sɪˈkjʊrɪtɪ|noun|the state of being free from danger or injury|安全，安全性|We support the armed services in the name of national security.|2|1|CET4,CET6,TOEFL
see|siː|verb|perceive by sight or have the power to perceive by sight|看见，查看|You have to be a good observer to see all the details.|1|1|
semblance|ˈsembləns|noun|an outward or token appearance or form that is deliberately misleading|外表，伪装|He hoped his claims would have a semblance of authenticity.|6|6|TOEFL,IELTS,GRE
sequence|ˈsiːkwəns|noun|serial arrangement in which things follow in logical order or a recurrent pattern|序列，续发事件|The sequence of names was alphabetical.|3|3|CET4,CET6,TOEFL,IELTS
serendipity|ˌserənˈdɪpɪtɪ|noun|chance discovery of something good|意外的幸运发现|Our meeting was pure serendipity.|6|6|GRE,Academic
series|ˈsɪəriːz|noun|similar things placed in order or happening one after another|串联，序列|They were investigating a series of bank robberies.|2|2|CET4,CET6,IELTS
session|ˈseʃən|noun|a meeting for execution of a group's functions|期间，开庭期|It was the opening session of the legislature.|2|2|CET4,CET6,TOEFL,IELTS
set|set|noun|a group of things of the same kind that belong together and are so used|日落，同伙|A set of books.|2|1|IELTS
shade|ʃeɪd|noun|relative darkness caused by light rays being intercepted by an opaque body|荫，阴暗|It is much cooler in the shade.|3|3|CET4,CET6,TOEFL
shop|ʃɒp|noun|a mercantile establishment for the retail sale of goods or services|商店，工厂|He bought it at a shop on Cape Cod.|2|2|IELTS
shower|ˈʃaʊə|noun|a plumbing fixture that sprays water over you|阵雨，淋浴|They installed a shower in the bathroom.|3|3|CET4,CET6,TOEFL,IELTS
side|saɪd|noun|a place within a region identified relative to a center or reference location|旁边，侧|They always sat on the right side of the church.|2|1|IELTS
sidle|ˈsaɪdl|verb|move unobtrusively or furtively|横着走，悄悄贴近|The young man began to sidle near the pretty girl sitting on the log.|6|6|GRE
sight|saɪt|noun|an instance of visual perception|景观，视力|The sight of his wife brought him back to reality.|2|2|CET4,CET6,TOEFL,IELTS
significance|sɪgˈnɪfɪkəns|noun|the quality of being significant|重要性，意义|Do not underestimate the significance of nuclear power.|3|3|CET4,CET6,TOEFL
significant|sɪgˈnɪfɪkənt|adj|important enough to matter|显著的|We made significant progress.|3|2|CET4,CET6,TOEFL,IELTS,GRE,Academic
simplify|ˈsɪmplɪfaɪ|verb|make simpler or easier or reduce in complexity or extent|单一化，简单化|We had to simplify the instructions.|5|5|CET4,CET6,IELTS
skeleton|ˈskelətn|noun|something reduced to its minimal form|骨骼，骨瘦如柴的人|The battalion was a mere skeleton of its former self.|5|5|CET6,TOEFL,IELTS,GRE
slope|sləʊp|noun|an elevated geological formation|倾斜，斜坡|He climbed the steep slope.|3|3|CET4,CET6,TOEFL,IELTS
sorrow|ˈsɒrəʊ|noun|an emotion of great sadness associated with loss or bereavement|悲伤，哀惜|He tried to express his sorrow at her loss.|5|5|CET4,CET6
space|speɪs|noun|the unlimited expanse in which everything is located|位置，空间|They tested his ability to locate objects in space.|2|1|CET4,CET6,IELTS
spade|speɪd|noun|a playing card in the major suit that has one or more black figures on it|铲子，锄|She led a low spade.|6|6|CET4,CET6
span|spæn|noun|the complete duration of something|指距，全长|The job was finished in the span of an hour.|4|4|CET4,CET6,TOEFL,IELTS,GRE
sparkle|ˈspɑːkl|noun|merriment expressed by a brightness or gleam or animation of countenance|闪耀，火花|He had a sparkle in his eye.|6|6|CET4,CET6,IELTS
specific|spɪˈsɪfɪk|adj|clearly defined|具体的|Give a specific example.|3|2|CET4,CET6,TOEFL,IELTS,Academic
speck|spek|noun|a very small spot|斑点，有斑点的东西|The plane was just a speck in the sky.|6|6|TOEFL,GRE
sphere|sfɪə|noun|a particular environment or walk of life|球，球面|His social sphere is limited.|4|4|CET4,CET6,TOEFL,IELTS
spring|sprɪŋ|noun|the season of growth|春天，弹簧|The emerging buds were a sure sign of spring.|2|2|TOEFL,IELTS
squeeze|skwiːz|noun|the act of gripping and pressing firmly|紧握，挤|He gave her cheek a playful squeeze.|3|3|CET4,CET6,TOEFL,IELTS,GRE
staff|stɑːf|noun|personnel who assist their superior in carrying out an assigned task|全体人员，工作班子|The hospital has an excellent nursing staff.|2|2|CET4,CET6,TOEFL,IELTS
stain|steɪn|noun|a soiled or discolored appearance|污染，污点|The wine left a dark stain.|5|5|CET4,CET6,TOEFL,IELTS,GRE
state|steɪt|noun|the territory occupied by one of the constituent administrative districts of a nation|州，状态|His state is in the deep south.|2|1|CET4,CET6
station|ˈsteɪʃən|noun|a facility equipped with special equipment and personnel for a particular purpose|车站，站|He started looking for a gas station.|2|2|IELTS
status|ˈsteɪtəs|noun|the relative position or standing of things or especially persons in a society|状态，情形|He had the status of a minor.|2|2|CET4,CET6,TOEFL,IELTS,GRE
stew|stjuː|noun|agitation resulting from active worry|炖，烦恼|Don't get in a stew.|5|5|CET6,TOEFL
stick|stɪk|noun|an implement consisting of a length of wood|棍，棒|The kid had a candied apple on a stick.|2|2|CET4,CET6,TOEFL,IELTS
story|ˈstɔːrɪ|noun|an account of events|故事|Tell me a story.|3|1|IELTS,Academic
strike|straɪk|noun|a group's refusal to work in protest against low pay or bad work conditions|罢工，打击|The strike lasted more than a month before it was settled.|2|2|CET4,CET6,TOEFL,IELTS
strip|strɪp|noun|a relatively long narrow piece of something|长条，条状|He felt a flat strip of muscle.|3|3|CET4,CET6,TOEFL,IELTS,GRE
studio|ˈstjuːdɪəʊ|noun|workplace for the teaching or practice of an art|工作室，画室|She ran a dance studio.|2|2|CET6,TOEFL,IELTS,GRE
subject|ˈsʌbdʒekt|noun|the subject matter of a conversation or discussion|科目，主题|He didn't want to discuss that subject.|2|1|IELTS,GRE
subterfuge|ˈsʌbtəfjuːdʒ|noun|something intended to misrepresent the true nature of an activity|遁辞，借口|He wasn't sick--it was just a subterfuge.|6|6|GRE
subtle|ˈsʌtl|adj|hard to notice|微妙的|There is a subtle difference.|3|3|CET6,TOEFL,IELTS,GRE,Academic
sufficient|səˈfɪʃənt|adj|as much as needed|充足的|One hour is sufficient.|3|3|CET4,CET6,TOEFL,IELTS,GRE,Academic
suggest|səgˈdʒest|verb|offer an idea|建议|I suggest a short break.|3|1|TOEFL,Academic
sum|sʌm|noun|a quantity of money|总数，总和|He borrowed a large sum.|4|4|CET4,CET6,TOEFL
support|səˈpɔːt|noun|the activity of providing for or maintaining by supplying with money or necessities|支持，支撑|His support kept the family together.|3|1|CET4,CET6,IELTS,Academic
surgery|ˈsɜːdʒərɪ|noun|the branch of medical science that treats disease or injury by operative procedures|外科，手术|He is professor of surgery at the Harvard Medical School.|2|2|CET4,CET6,TOEFL,IELTS
sustainable|səˈsteɪnəbl|adj|able to continue over time|可持续的|We need sustainable farming methods.|4|4|Academic
swimming|ˈswɪmɪŋ|noun|the act of swimming|游泳，眩晕|It was the swimming they enjoyed most.|4|4|IELTS
swing|swɪŋ|noun|a state of steady vigorous action that is characteristic of an activity|摇摆，振幅|The party went with a swing.|3|3|CET4,CET6,TOEFL,IELTS,GRE
syndrome|ˈsɪndrəʊm|noun|a complex of concurrent things|并发症状，综合征|Every word has a syndrome of meanings.|4|4|GRE
synthesize|ˈsɪnθɪsaɪz|verb|combine into a whole|综合|We synthesize evidence from several studies.|6|6|CET6,TOEFL
tackle|ˈtækl|noun|the person who plays that position on a football team|工具，复滑车|The right tackle is a straight A student.|4|4|CET6,TOEFL,IELTS,GRE
tangle|ˈtæŋgl|noun|a twisted and tangled mass that is highly interwoven|缠结，纠结的一团|They carved their way through the tangle of vines.|5|5|CET6,TOEFL,IELTS,GRE
tape|teɪp|noun|a long thin piece of cloth or paper as used for binding or fastening|带子，录音带|He used a piece of tape for a belt.|2|2|CET4,CET6,TOEFL,IELTS
teaching|ˈtiːtʃɪŋ|noun|the profession of a teacher|教学，学说|He prepared for teaching while still in college.|2|2|CET4,CET6,IELTS
terrain|ˈtereɪn|noun|a piece of ground having specific characteristics or military potential|地带，地区|They decided to attack across the rocky terrain.|4|4|CET6,TOEFL,IELTS,GRE
textbook|ˈtekstbʊk|noun|a book prepared for use in schools or colleges|教科书|His economics textbook is in its tenth edition.|4|4|CET4,CET6,IELTS
text|tekst|noun|the words of something written|文本，正文|There were more than a thousand words of text.|3|2|IELTS,Academic
therefore|ˈðeəfɔː|adv|for that reason|因此|The road was closed and therefore we walked.|3|2|CET4,CET6,TOEFL,Academic
think|θɪŋk|verb|use your mind to consider|思考|Think about the question.|2|1|
threshold|ˈθreʃəʊld|noun|the starting point for a new state or experience|门槛，入口|On the threshold of manhood.|4|4|CET6,TOEFL,IELTS
time|taɪm|noun|duration measured in moments or hours|时间|We have enough time.|1|1|IELTS
tolerate|ˈtɒləreɪt|verb|put up with something or somebody unpleasant|宽容，容许|He learned to tolerate the heat.|4|4|CET4,CET6,TOEFL
tone|təʊn|noun|the quality of a person's voice|音调，音质|He began in a conversational tone.|3|3|CET4,CET6
topic|ˈtɒpɪk|noun|the subject matter of a conversation or discussion|主题，论题|It was a very sensitive topic.|3|3|CET4,CET6,TOEFL,IELTS
top|tɒp|noun|the upper part of anything|顶部，顶端|The title should be written at the top of the first page.|2|1|CET4,CET6,IELTS
torpor|ˈtɔːpə|noun|a state of motor and mental inactivity with a partial suspension of sensibility|麻木，无感觉|He fell into a deep torpor.|6|6|TOEFL,GRE
touch|tʌtʃ|noun|the event of something coming in contact with the body|触觉，碰|He longed for the touch of her hand.|2|2|CET4,CET6,TOEFL
tour|tʊə|noun|a journey or route all the way around a particular place or area|旅游，观光旅行|They took an extended tour of Europe.|2|2|CET4,CET6,IELTS
town|taʊn|noun|an urban area with a fixed boundary that is smaller than a city|城镇，市|They drive through town on their way to work.|2|1|IELTS
trace|treɪs|noun|a just detectable amount|痕迹，踪迹|He speaks French with a trace of an accent.|3|3|CET4,CET6,TOEFL,IELTS
travel|ˈtrævl|noun|the act of going from one place to another|旅行，游历|He enjoyed selling but he hated the travel.|2|2|IELTS
trend|trend|noun|a general direction of change|趋势|The figures show a downward trend.|2|2|CET4,CET6,TOEFL,IELTS,GRE
trial|ˈtraɪəl|noun|the act of testing something|审判，试验|He called each flip of the coin a new trial.|2|2|CET4,CET6,TOEFL,IELTS
trick|trɪk|noun|a cunning or deceitful action or device|诡计，欺诈|He played a trick on me.|3|3|CET4,CET6,TOEFL,IELTS
triumph|ˈtraɪəmf|noun|a successful ending of a struggle or contest|凯旋，胜利|The agreement was a triumph for common sense.|4|4|CET4,CET6,TOEFL,IELTS,GRE
trouble|ˈtrʌbl|noun|a source of difficulty|烦恼，麻烦|One trouble after another delayed the job.|2|2|TOEFL,IELTS
twilight|ˈtwaɪlaɪt|noun|the time of day immediately following sunset|暮光，曙光|He loved the twilight.|5|5|CET6,IELTS
type|taɪp|noun|a subdivision of a particular kind of thing|类型，样式|What type of sculpture do you prefer?|2|1|CET4,CET6,IELTS
ubiquitous|juːˈbɪkwɪtəs|adj|found everywhere|无处不在的|Smartphones are ubiquitous today.|6|5|GRE,Academic
understand|ˌʌndəˈstænd|verb|grasp the meaning of|理解|I understand the question.|3|1|TOEFL,Academic
union|ˈjuːnjən|noun|an organization of employees formed to bargain with the employer|联盟，联合|You have to join the union in order to get a job.|2|2|CET4,CET6,TOEFL,IELTS
unity|ˈjuːnɪtɪ|noun|an undivided or unbroken completeness or totality with nothing wanting|一致，联合|He took measures to insure the territorial unity of Croatia.|4|4|CET4,CET6,TOEFL
unit|ˈjuːnɪt|noun|any division of quantity accepted as a standard of measurement or exchange|单位，分队|The dollar is the United States unit of currency.|2|2|CET4,CET6
universe|ˈjuːnɪvɜːs|noun|everything that exists anywhere|宇宙，星系|They study the evolution of the universe.|3|3|CET4,CET6,TOEFL
use|juːs|noun|the act of using|使用，习惯|He warned against the use of narcotic drugs.|3|1|Academic
utmost|ˈʌtməʊst|noun|the greatest possible degree|极限，最大限度|He tried his utmost.|6|6|CET4,CET6,IELTS
vaccinate|ˈvæksɪneɪt|verb|perform vaccinations or produce immunity in by inoculation|预防接种|We vaccinate against scarlet fever.|6|6|CET6,TOEFL,GRE
variety|vəˈraɪətɪ|noun|a collection containing a variety of sorts of things|多样，种类|He had a variety of disorders.|2|2|CET4,CET6,TOEFL,IELTS
vary|ˈveərɪ|verb|differ|变化|Prices vary by season.|3|3|CET4,CET6,TOEFL,IELTS,Academic
verify|ˈverɪfaɪ|verb|confirm the truth of|证明，查证|Please verify that the doors are closed.|4|4|CET4,CET6,TOEFL,GRE
vicinity|vɪˈsɪnɪtɪ|noun|a surrounding or nearby region|附近，邻近|The plane crashed in the vicinity of Asheville.|5|5|CET6,TOEFL,IELTS,GRE
viewpoint|ˈvjuːpɒɪnt|noun|a mental position from which things are viewed|观点|We should consider this problem from the viewpoint of the Russians.|5|5|CET4,CET6
vim|vɪm|noun|a healthy capacity for vigorous activity|精力，生气|He seemed full of vim and vigor.|6|6|GRE
vision|ˈvɪʒən|noun|a vivid mental image|视觉，眼光|He had a vision of his own death.|2|2|CET4,CET6,TOEFL
vocabulary|vəˈkæbjʊlərɪ|noun|the words someone knows|词汇量|Reading builds vocabulary.|4|4|CET4,CET6,IELTS,Academic
voice|vɒɪs|noun|the distinctive quality or pitch or condition of a person's speech|声音，嗓音|A shrill voice sounded behind us.|2|1|CET4,CET6
vote|vəʊt|noun|a choice that is made by counting the number of people in favor of each alternative|投票，选举|They allowed just one vote per person.|2|2|CET4,CET6,TOEFL
warning|ˈwɔːnɪŋ|noun|a message informing of danger|警告，预告|A warning that still more bombs could explode.|3|3|CET6
waste|weɪst|noun|any materials unused and rejected as worthless or unwanted|浪费，废物|They collect the waste once a week.|3|3|CET4,CET6,IELTS,GRE
whimsy|ˈhwɪmzɪ|noun|an odd or fanciful or capricious idea|怪念头，离奇的东西|He had a whimsy about flying to the moon.|6|6|GRE
whirl|hwɜːl|noun|confused movement|回旋，旋转|He was caught up in a whirl of work.|5|5|CET4,CET6,IELTS
whisker|ˈhwɪskə|noun|a very small distance or space|腮须，胡须|They lost the election by a whisker.|6|6|CET6
word|wɜːd|noun|a single unit of language|单词|What does this word mean?|1|1|
work|wɜːk|noun|activity directed toward making or doing something|工作，劳动|She checked several points needing further work.|1|1|
wreckage|ˈrekɪdʒ|noun|the remaining parts of something that has been wrecked|残骸，失事|They searched the wreckage for signs of survivors.|5|5|CET4,GRE
wreck|rek|noun|something or someone that has suffered ruin or dilapidation|失事，残骸|The house was a wreck when they bought it.|5|5|CET4,CET6,TOEFL,IELTS
wrench|ˈrentʃ|noun|a sharp strain on muscles or ligaments|扳钳，扳手|The wrench to his knee occurred as he fell.|6|6|CET6,IELTS,GRE
wrestle|ˈresl|noun|the act of engaging in close hand-to-hand combat|摔跤，角力|They had a fierce wrestle.|5|5|CET6,IELTS
wrestling|ˈreslɪŋ|noun|the act of engaging in close hand-to-hand combat|摔跤|We watched his grappling and wrestling with the bully.|5|5|TOEFL
write|raɪt|verb|form words on paper or a screen|写|Please write your name.|1|1|
yardstick|ˈjɑːdstɪk|noun|a measure or standard used for comparison|码尺，计算标准|On what kind of yardstick is he basing his judgment?|6|6|TOEFL`;
const phrases = `pick up|pɪk ʌp|phrasal-verb|lift or collect|捡起，接走|Can you pick up the parcel?|3|3|Phrasal
call off|kɔːl ɒf|phrasal-verb|cancel|取消|They had to call off the game.|3|3|Phrasal
look up|lʊk ʌp|phrasal-verb|search for information|查阅|Look up the word in a dictionary.|3|3|Phrasal
put out|pʊt aʊt|phrasal-verb|extinguish|扑灭|We put out the fire.|3|3|Phrasal
turn down|tɜːn daʊn|phrasal-verb|refuse or reduce|拒绝，调低|Why turn down the offer?|3|3|Phrasal
figure out|ˈfɪɡə aʊt|phrasal-verb|solve or understand|弄明白|Can you figure out the answer?|3|3|Phrasal
bring up|brɪŋ ʌp|phrasal-verb|mention|提起|Please bring up the issue tomorrow.|3|3|Phrasal
carry out|ˈkæri aʊt|phrasal-verb|perform|执行|We carry out regular checks.|3|3|Phrasal
set up|set ʌp|phrasal-verb|establish or arrange|设立，安排|We set up a meeting.|3|3|Phrasal
take down|teɪk daʊn|phrasal-verb|write down or remove|记下，取下|Take down the address.|3|3|Phrasal
give away|ɡɪv əˈweɪ|phrasal-verb|reveal or donate|泄露，赠送|Do not give away the ending.|3|3|Phrasal
make up|meɪk ʌp|phrasal-verb|invent|编造|She likes to make up stories.|3|3|Phrasal
hand in|hænd ɪn|phrasal-verb|submit|提交|Hand in your papers.|3|3|Phrasal
work out|wɜːk aʊt|phrasal-verb|solve or calculate|解决，算出|Work out the total cost.|3|3|Phrasal
give up|ɡɪv ʌp|phrasal-verb|stop trying|放弃|Do not give up.|3|3|Phrasal
put off|pʊt ɒf|phrasal-verb|postpone|推迟|We put off the trip.|3|3|Phrasal
turn on|tɜːn ɒn|phrasal-verb|activate|打开|Turn on the light.|3|3|Phrasal
turn off|tɜːn ɒf|phrasal-verb|switch off|关掉|Turn off the fan.|3|3|Phrasal
take off|teɪk ɒf|phrasal-verb|remove or leave the ground|脱下，起飞|Take off your coat.|3|3|Phrasal
point out|pɔɪnt aʊt|phrasal-verb|draw attention to|指出|Let me point out a mistake.|3|3|Phrasal
find out|faɪnd aʊt|phrasal-verb|discover|查明|We must find out the truth.|3|3|Phrasal
put on|pʊt ɒn|phrasal-verb|dress in|穿上|Put on your coat.|3|3|Phrasal
write down|raɪt daʊn|phrasal-verb|record in writing|写下|Write down the number.|3|3|Phrasal
throw away|θrəʊ əˈweɪ|phrasal-verb|discard|扔掉|Throw away the wrapper.|3|3|Phrasal
put away|pʊt əˈweɪ|phrasal-verb|return to storage|收好|Put away your toys.|3|3|Phrasal
make up for|meɪk ʌp fɔː|phrasal-verb|compensate for|弥补|We can make up for lost time.|3|3|Phrasal
come up with|kʌm ʌp wɪð|phrasal-verb|devise|想出|Can you come up with a plan?|3|3|Phrasal
look forward to|lʊk ˈfɔːwəd tuː|phrasal-verb|await with pleasure|期待|I look forward to seeing you.|3|3|Phrasal
run out of|rʌn aʊt əv|phrasal-verb|use the last of|用完|We may run out of water.|3|3|Phrasal
break the ice|breɪk ði aɪs|idiom|ease social tension|打破僵局|A joke can break the ice.|4|3|Idiom
in light of|ɪn laɪt əv|collocation|considering|鉴于|We changed course in light of the evidence.|3|3|Academic
by and large|baɪ ən lɑːdʒ|idiom|generally|总的来说|By and large the trip went well.|4|3|Idiom
take for granted|teɪk fə ˈɡrɑːntɪd|idiom|assume without question|认为理所当然|We take for granted that water is safe.|4|3|Idiom
come to terms with|kʌm tə tɜːmz wɪð|idiom|accept a difficult reality|接受现实|He must come to terms with the loss.|4|3|Idiom
in the wake of|ɪn ðə weɪk əv|collocation|following an event|在…之后|Prices rose in the wake of the storm.|3|3|Academic
on the verge of|ɒn ðə vɜːdʒ əv|collocation|very close to|濒临|She was on the verge of tears.|3|3|Academic
at odds with|æt ɒdz wɪð|collocation|in conflict with|与…不一致|His story is at odds with the facts.|3|3|Academic
out of the blue|aʊt əv ðə bluː|idiom|unexpectedly|出乎意料|She called out of the blue.|4|3|Idiom
rule of thumb|ruːl əv θʌm|idiom|a practical guideline|经验法则|This is a useful rule of thumb.|4|3|Idiom
give rise to|ɡɪv raɪz tuː|collocation|cause|引起|Delays give rise to complaints.|3|3|Academic
bear in mind|beə ɪn maɪnd|idiom|remember|牢记|Bear in mind that tickets sell fast.|4|3|Idiom
in accordance with|ɪn əˈkɔːdəns wɪð|collocation|following a rule|依照|We acted in accordance with the law.|3|3|Academic
on behalf of|ɒn bɪˈhɑːf əv|collocation|representing|代表|I speak on behalf of the team.|3|3|Academic
with respect to|wɪð rɪˈspekt tuː|collocation|concerning|关于|I have a question with respect to pay.|3|3|Academic
as a matter of fact|æz ə ˈmætər əv fækt|idiom|actually|事实上|As a matter of fact, I agree.|4|3|Idiom
for the sake of|fə ðə seɪk əv|collocation|for the benefit of|为了|We stayed for the sake of the children.|3|3|Academic
in spite of|ɪn spaɪt əv|collocation|despite|尽管|We walked in spite of the rain.|3|3|Academic
by virtue of|baɪ ˈvɜːtʃuː əv|collocation|because of|凭借|She qualified by virtue of her experience.|3|3|Academic
turn a blind eye|tɜːn ə blaɪnd aɪ|idiom|deliberately ignore|视而不见|We cannot turn a blind eye to fraud.|4|3|Idiom
bite the bullet|baɪt ðə ˈbʊlɪt|idiom|face something difficult|硬着头皮做|I had to bite the bullet and pay.|4|3|Idiom
spill the beans|spɪl ðə biːnz|idiom|reveal a secret|泄密|Please do not spill the beans.|4|3|Idiom
burn the midnight oil|bɜːn ðə ˈmɪdnaɪt ɔɪl|idiom|work late at night|开夜车|We had to burn the midnight oil.|4|3|Idiom
cut corners|kʌt ˈkɔːnəz|idiom|skip necessary steps|偷工减料|Never cut corners on safety.|4|3|Idiom
hit the nail on the head|hɪt ðə neɪl ɒn ðə hed|idiom|identify the exact issue|一针见血|You hit the nail on the head.|4|3|Idiom
once in a blue moon|wʌns ɪn ə bluː muːn|idiom|very rarely|极少|We meet once in a blue moon.|4|3|Idiom
under the weather|ˈʌndə ðə ˈweðə|idiom|slightly ill|不舒服|I feel under the weather.|4|3|Idiom
piece of cake|piːs əv keɪk|idiom|something very easy|小菜一碟|The test was a piece of cake.|4|3|Idiom
cost an arm and a leg|kɒst ən ɑːm ənd ə leɡ|idiom|be very expensive|价格昂贵|The repairs cost an arm and a leg.|4|3|Idiom
a blessing in disguise|ə ˈblesɪŋ ɪn dɪsˈɡaɪz|idiom|something bad that turns out well|因祸得福|The delay was a blessing in disguise.|4|3|Idiom
call it a day|kɔːl ɪt ə deɪ|idiom|stop working for now|收工|Let us call it a day.|4|3|Idiom
get out of hand|ɡet aʊt əv hænd|idiom|become uncontrollable|失控|Things can get out of hand.|4|3|Idiom
miss the boat|mɪs ðə bəʊt|idiom|lose an opportunity|错失良机|Apply now or miss the boat.|4|3|Idiom
pull someone's leg|pʊl ˈsʌmwʌnz leɡ|idiom|tease someone|开玩笑|He loves to pull my leg.|4|3|Idiom
wrap one's head around|ræp wʌnz hed əˈraʊnd|idiom|manage to understand|理解|I cannot wrap my head around it.|4|3|Idiom
make a decision|meɪk ə dɪˈsɪʒən|collocation|choose a course of action|作决定|We must make a decision.|3|3|Academic
pay attention to|peɪ əˈtenʃən tuː|collocation|focus on|注意|Pay attention to the signs.|3|3|Academic
take into account|teɪk ˈɪntu əˈkaʊnt|collocation|consider|考虑到|Take into account the cost.|3|3|Academic
play a role in|pleɪ ə rəʊl ɪn|collocation|help shape|在…中起作用|Genes play a role in growth.|3|3|Academic`;
export const levels: CefrLevel[] = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
export interface EnglishEntry {
  w: string;
  ipa: string;
  pos: string;
  defs: { en: string; zh: string }[];
  ex: string;
  cefr: CefrLevel;
  tags: (
    | 'Oxford3000'
    | 'Oxford5000'
    | 'CET4'
    | 'CET6'
    | 'IELTS'
    | 'TOEFL'
    | 'GRE'
    | 'Academic'
    | 'Idiom'
    | 'Phrasal'
  )[];
  freq: number;
  collocations?: string[];
}
// Columns: headword, IPA, POS, EN, ZH, example, estimated level, frequency band, study tags.
// Levels and bands are learner hints, not official exam classifications.
function decode(rows: string): EnglishEntry[] {
  return rows.split('\n').map((row) => {
    const [w, ipa, pos, en, zh, ex, level, band, tags] = row.split('|') as [
      string,
      string,
      string,
      string,
      string,
      string,
      string,
      string,
      string,
    ];
    return {
      w,
      ipa,
      pos,
      defs: [{ en, zh }],
      ex,
      cefr: levels[Number(level) - 1]!,
      freq: Number(band),
      tags: tags ? (tags.split(',') as EnglishEntry['tags']) : [],
    };
  });
}
export const phraseEntries = decode(phrases);
const basics = `be|biː|verb|exist or have a particular quality|是，存在|Be careful.|1|1|
have|hæv|verb|own or possess|有|I have a bike.|1|1|
go|ɡəʊ|verb|move to another place|去|We go home at six.|1|1|
world|wɜːld|noun|the earth and its people|世界|We traveled around the world.|1|1|
make|meɪk|verb|create or produce|制作|I make bread every morning.|1|1|
child|tʃaɪld|noun|a young person|儿童|The child smiled.|1|1|
study|ˈstʌdi|verb|spend time learning|学习|I study English every day.|1|1|
take|teɪk|verb|carry to another place|拿走|Take your coat with you.|1|1|
color|ˈkʌlə|noun|a quality such as red or blue|颜色|What color is it?|1|1|
analyze|ˈænəlaɪz|verb|examine in detail|分析|We analyze the results.|4|3|Academic,TOEFL,IELTS
walk|wɔːk|verb|move on foot|步行|We walk to school.|1|1|
speak|spiːk|verb|say words aloud|说话|Please speak slowly.|1|1|
apple|ˈæpəl|noun|a round fruit with red or green skin|苹果|I ate an apple.|1|2|
mouse|maʊs|noun|a small rodent|老鼠|A mouse ran past.|1|2|
pragmatic|præɡˈmætɪk|adj|guided by practical results|务实的|We took a pragmatic approach.|5|5|GRE,Academic`;
export const englishCoreLexicon = [...decode(basics), ...decode(words), ...phraseEntries];
export const englishIndex = new Map(englishCoreLexicon.map((entry) => [entry.w, entry]));
for (const entry of phraseEntries) {
  const base = englishIndex.get(entry.w.split(' ')[0]!);
  if (base) (base.collocations ??= []).push(entry.w);
}
