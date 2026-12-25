# QueryShelf 本地向量化可行性实验 v2（池化方式诊断）

- macOS：Version 27.0.1 (Build 26A434)
- 数据：36 张合成参考卡片，24 条需求
- v1 结果：词法 Recall@5=0.737，本地向量（整卡平均池化）Recall@5=0.123，混合=0.642
- v2 目的：排除池化方式与卡片文本长度的影响，比较多种向量构造方式

## 本地模型
- modelIdentifier：12784592-5D67-4F4C-83D6-A346519146AE，revision：1，dimension：512，maximumSequenceLength：256
- 支持语言：ja, ko, zh-Hans, zh-Hant，资源已在设备上：是
- requestAssets：NLContextualEmbeddingAssetsResult(rawValue: 0)
- 模型加载耗时：44.5 ms
- 全部变体向量计算耗时：1156.1 ms

## 评测结果

| 方法 | Recall@1 | Recall@3 | Recall@5 | MRR | Primary@1 |
|---|---:|---:|---:|---:|---:|
| 词法基线 | 0.508 | 0.674 | 0.737 | 0.951 | 0.833 |
| 向量·整卡平均池化(v1) | 0.076 | 0.090 | 0.123 | 0.275 | 0.167 |
| 向量·整卡含特殊token平均 | 0.062 | 0.104 | 0.128 | 0.255 | 0.125 |
| 向量·首token(CLS) | 0.021 | 0.135 | 0.225 | 0.252 | 0.083 |
| 向量·仅标题平均 | 0.090 | 0.099 | 0.107 | 0.296 | 0.167 |
| 向量·短卡片平均 | 0.080 | 0.119 | 0.142 | 0.295 | 0.125 |
| 向量·整卡平均+中心化 | 0.021 | 0.090 | 0.113 | 0.222 | 0.083 |
| 向量·短卡片+中心化 | 0.104 | 0.113 | 0.121 | 0.317 | 0.167 |
| 混合 RRF（词法+最佳向量） | 0.231 | 0.508 | 0.642 | 0.617 | 0.333 |

最佳向量变体：向量·首token(CLS)

判读参考：任一变体 Recall@5 接近或超过词法 0.737，且混合高于词法，说明 Apple 本地向量可用、只是构造方式要选对；若所有变体都远低于词法，说明该模型不适合做语义检索，应转向捆绑专用 embedding 模型或放弃向量、只做词法+同义词+反馈学习。

## 逐条查询 Top 5（词法 / 最佳向量 / 混合，✓ 为期望命中）

### q01 每个院系现在有多少老师在岗
期望：history:college_teacher_count、table:dm_org、table:dwd_teacher_basic、table:dwd_teacher_status、rule:active_teacher
- 词法：✓table:dwd_teacher_basic (0.000) | ✓table:dwd_teacher_status (0.000) | ✓table:dm_org (0.000) | table:dwd_undergrad (0.000) | table:dwd_grad (0.000)
- 向量：history:foreign_student (1.000) | ✓history:college_teacher_count (1.000) | ✓rule:active_teacher (1.000) | history:senior_title_ratio (1.000) | code:identity (1.000)
- 混合：✓table:dwd_teacher_status (0.029) | table:dwd_student_score (0.029) | table:dwd_teacher_degree (0.029) | ✓table:dwd_teacher_basic (0.028) | table:dwd_undergrad (0.028)

### q02 统计各单位从事教学科研工作的人员数量
期望：rule:fulltime_teacher、table:dwd_teacher_basic、table:dm_org
- 词法：✓rule:fulltime_teacher (0.351) | rule:active_teacher (0.104) | table:dwd_research_project (0.053) | history:college_teacher_count (0.049) | table:dwd_retired (0.037)
- 向量：history:senior_title_ratio (1.000) | history:college_teacher_count (1.000) | history:foreign_student (1.000) | history:student_avg_score (1.000) | rule:active_teacher (1.000)
- 混合：history:college_teacher_count (0.032) | ✓rule:fulltime_teacher (0.032) | history:senior_title_ratio (0.032) | rule:active_teacher (0.032) | table:dwd_research_project (0.030)

### q03 哪些学院正副教授占教师总数的比例最高
期望：history:senior_title_ratio、rule:senior_title、table:dwd_teacher_title、table:dm_org
- 词法：✓history:senior_title_ratio (0.434) | ✓rule:senior_title (0.095) | ✓table:dwd_teacher_title (0.076) | rule:fulltime_teacher (0.073) | table:dwd_foreign_teacher (0.062)
- 向量：✓history:senior_title_ratio (1.000) | history:foreign_student (1.000) | history:student_avg_score (1.000) | history:college_teacher_count (1.000) | rule:fulltime_teacher (1.000)
- 混合：✓history:senior_title_ratio (0.033) | history:foreign_student (0.031) | rule:fulltime_teacher (0.031) | history:student_avg_score (0.031) | ✓rule:senior_title (0.030)

### q04 本科在读学生按专业分布
期望：table:dwd_undergrad、rule:current_student、code:student_status
- 词法：✓code:student_status (0.163) | ✓table:dwd_undergrad (0.157) | history:student_avg_score (0.153) | ✓rule:current_student (0.112) | history:foreign_student (0.103)
- 向量：history:student_avg_score (1.000) | history:senior_title_ratio (1.000) | history:foreign_student (1.000) | ✓rule:current_student (1.000) | rule:fulltime_teacher (1.000)
- 混合：history:student_avg_score (0.032) | history:foreign_student (0.031) | ✓rule:current_student (0.031) | ✓code:student_status (0.031) | code:identity (0.030)

### q05 每位导师带了多少硕士和博士
期望：table:dwd_grad
- 词法：✓table:dwd_grad (0.218) | table:dwd_teacher_degree (0.123) | table:dwd_teacher_basic (0.000) | table:dwd_teacher_status (0.000) | table:dm_org (0.000)
- 向量：history:foreign_student (1.000) | history:senior_title_ratio (1.000) | history:student_avg_score (1.000) | rule:fulltime_teacher (1.000) | history:college_teacher_count (1.000)
- 混合：table:dwd_teacher_degree (0.031) | ✓table:dwd_grad (0.029) | table:dwd_student_score (0.028) | table:dwd_teacher_status (0.028) | table:dwd_teacher_basic (0.028)

### q06 各学院平均分和不及格情况
期望：history:student_avg_score、table:dwd_student_score、table:dwd_undergrad
- 词法：✓history:student_avg_score (0.411) | history:foreign_student (0.142) | history:college_teacher_count (0.131) | history:senior_title_ratio (0.126) | ✓table:dwd_undergrad (0.024)
- 向量：history:senior_title_ratio (1.000) | history:foreign_student (1.000) | ✓history:student_avg_score (1.000) | history:college_teacher_count (1.000) | table:ods_teacher_raw (1.000)
- 混合：✓history:student_avg_score (0.032) | history:foreign_student (0.032) | history:senior_title_ratio (0.032) | history:college_teacher_count (0.031) | ✓table:dwd_undergrad (0.029)

### q07 拥有博士学位的老师比例是多少
期望：table:dwd_teacher_degree、table:dwd_teacher_basic
- 词法：✓table:dwd_teacher_degree (0.264) | history:senior_title_ratio (0.090) | table:dwd_grad (0.058) | ✓table:dwd_teacher_basic (0.000) | table:dwd_teacher_status (0.000)
- 向量：history:senior_title_ratio (1.000) | rule:current_student (1.000) | history:foreign_student (1.000) | history:student_avg_score (1.000) | rule:fulltime_teacher (1.000)
- 混合：history:senior_title_ratio (0.033) | ✓table:dwd_teacher_degree (0.030) | table:dwd_grad (0.028) | table:dwd_student_score (0.028) | rule:current_student (0.027)

### q08 今年新立项的科研经费按负责人所在学院汇总
期望：table:dwd_research_project、table:dwd_teacher_basic、table:dm_org
- 词法：✓table:dwd_research_project (0.335) | history:college_teacher_count (0.092) | table:dwd_undergrad (0.074) | table:dwd_grad (0.069) | history:foreign_student (0.037)
- 向量：history:college_teacher_count (1.000) | history:foreign_student (1.000) | history:senior_title_ratio (1.000) | rule:active_teacher (1.000) | rule:fulltime_teacher (1.000)
- 混合：history:college_teacher_count (0.033) | history:foreign_student (0.032) | history:senior_title_ratio (0.031) | rule:fulltime_teacher (0.031) | ✓table:dwd_research_project (0.030)

### q09 外籍和港澳台老师名单
期望：table:dwd_foreign_teacher、code:gatq、table:dwd_teacher_basic
- 词法：✓table:dwd_foreign_teacher (0.348) | history:foreign_student (0.289) | ✓code:gatq (0.205) | ✓table:dwd_teacher_basic (0.000) | table:dwd_teacher_status (0.000)
- 向量：history:foreign_student (1.000) | history:senior_title_ratio (1.000) | history:college_teacher_count (1.000) | rule:fulltime_teacher (1.000) | history:student_avg_score (1.000)
- 混合：history:foreign_student (0.033) | ✓table:dwd_foreign_teacher (0.031) | ✓code:gatq (0.031) | ✓table:dwd_teacher_basic (0.028) | table:ods_teacher_raw (0.028)

### q10 离退休人员年龄分布
期望：table:dwd_retired、table:dwd_teacher_basic
- 词法：✓table:dwd_retired (0.589) | rule:active_teacher (0.070) | table:dwd_teacher_status (0.041) | code:staff_status (0.041) | code:identity (0.030)
- 向量：history:senior_title_ratio (1.000) | history:foreign_student (1.000) | history:student_avg_score (1.000) | ✓table:dwd_retired (1.000) | history:college_teacher_count (1.000)
- 混合：✓table:dwd_retired (0.032) | rule:active_teacher (0.031) | code:staff_status (0.030) | rule:current_student (0.030) | rule:fulltime_teacher (0.030)

### q11 各专业毕业生就业率
期望：table:dwd_employment、table:dwd_undergrad
- 词法：✓table:dwd_employment (0.567) | table:dwd_teacher_degree (0.053) | table:dwd_teacher_title (0.041) | code:student_status (0.039) | rule:current_student (0.035)
- 向量：history:senior_title_ratio (1.000) | history:foreign_student (1.000) | history:student_avg_score (1.000) | history:college_teacher_count (1.000) | rule:fulltime_teacher (1.000)
- 混合：history:foreign_student (0.031) | rule:current_student (0.031) | ✓table:dwd_employment (0.030) | table:dwd_teacher_degree (0.030) | code:student_status (0.030)

### q12 新生来自哪些省份
期望：table:dwd_admission
- 词法：✓table:dwd_admission (0.200) | table:dwd_teacher_basic (0.000) | table:dwd_teacher_status (0.000) | table:dm_org (0.000) | table:dwd_undergrad (0.000)
- 向量：history:foreign_student (1.000) | history:senior_title_ratio (1.000) | table:ods_teacher_raw (1.000) | rule:fulltime_teacher (1.000) | rule:current_student (1.000)
- 混合：✓table:dwd_admission (0.031) | table:ods_teacher_raw (0.029) | table:dwd_teacher_basic (0.029) | table:dwd_undergrad (0.029) | table:dwd_teacher_status (0.028)

### q13 奖学金获得者名单及金额
期望：table:dwd_student_aid、table:dwd_undergrad
- 词法：✓table:dwd_student_aid (0.294) | history:foreign_student (0.177) | table:dwd_salary (0.082) | table:dwd_teacher_basic (0.000) | table:dwd_teacher_status (0.000)
- 向量：history:senior_title_ratio (1.000) | history:foreign_student (1.000) | history:college_teacher_count (1.000) | history:student_avg_score (1.000) | ✓table:dwd_student_aid (1.000)
- 混合：history:foreign_student (0.032) | ✓table:dwd_student_aid (0.032) | table:dwd_teacher_basic (0.029) | table:dwd_teacher_degree (0.028) | table:ods_teacher_raw (0.028)

### q14 宿舍床位入住率
期望：table:dwd_dorm
- 词法：✓table:dwd_dorm (0.353) | table:dwd_teacher_basic (0.000) | table:dwd_teacher_status (0.000) | table:dm_org (0.000) | table:dwd_undergrad (0.000)
- 向量：history:foreign_student (1.000) | ✓table:dwd_dorm (1.000) | history:senior_title_ratio (1.000) | table:ods_teacher_raw (1.000) | history:student_avg_score (1.000)
- 混合：✓table:dwd_dorm (0.033) | table:dwd_teacher_basic (0.029) | table:ods_teacher_raw (0.029) | table:dwd_retired (0.028) | table:dwd_teacher_status (0.028)

### q15 图书馆借阅最热门的书
期望：table:dwd_library
- 词法：✓table:dwd_library (0.467) | table:dwd_teacher_basic (0.000) | table:dwd_teacher_status (0.000) | table:dm_org (0.000) | table:dwd_undergrad (0.000)
- 向量：code:student_status (1.000) | table:dwd_dorm (1.000) | ✓table:dwd_library (1.000) | code:staff_status (1.000) | table:dwd_student_aid (1.000)
- 混合：✓table:dwd_library (0.032) | table:dwd_teacher_status (0.029) | table:dwd_salary (0.028) | table:dwd_dorm (0.028) | table:dwd_student_score (0.028)

### q16 仪器设备原值按使用部门汇总
期望：table:dwd_asset、table:dm_org
- 词法：✓table:dwd_asset (0.316) | history:college_teacher_count (0.060) | ✓table:dm_org (0.058) | table:dwd_teacher_basic (0.000) | table:dwd_teacher_status (0.000)
- 向量：history:college_teacher_count (1.000) | history:foreign_student (1.000) | rule:active_teacher (1.000) | ✓table:dwd_asset (1.000) | code:staff_status (1.000)
- 混合：history:college_teacher_count (0.033) | ✓table:dwd_asset (0.032) | table:dwd_teacher_status (0.029) | table:dwd_teacher_basic (0.028) | table:ods_teacher_raw (0.028)

### q17 党员教师人数
期望：table:dwd_party_member、table:dwd_teacher_basic
- 词法：✓table:dwd_party_member (0.266) | rule:fulltime_teacher (0.134) | history:college_teacher_count (0.119) | table:dwd_foreign_teacher (0.115) | history:senior_title_ratio (0.109)
- 向量：history:senior_title_ratio (1.000) | history:foreign_student (1.000) | history:college_teacher_count (1.000) | history:student_avg_score (1.000) | rule:fulltime_teacher (1.000)
- 混合：history:senior_title_ratio (0.032) | history:college_teacher_count (0.032) | rule:fulltime_teacher (0.032) | ✓table:dwd_party_member (0.031) | table:dwd_foreign_teacher (0.028)

### q18 长病假和停职留薪人员名单
期望：table:dwd_teacher_status、code:staff_status、table:dwd_teacher_basic
- 词法：rule:active_teacher (0.353) | ✓table:dwd_teacher_status (0.178) | ✓code:staff_status (0.177) | history:foreign_student (0.144) | table:dwd_retired (0.036)
- 向量：history:foreign_student (1.000) | history:college_teacher_count (1.000) | history:senior_title_ratio (1.000) | rule:active_teacher (1.000) | ✓code:staff_status (1.000)
- 混合：rule:active_teacher (0.032) | history:foreign_student (0.032) | ✓code:staff_status (0.031) | code:identity (0.030) | ✓table:dwd_teacher_status (0.030)

### q19 外国留学生名单
期望：history:foreign_student、code:gatq、table:dwd_undergrad、table:dwd_grad
- 词法：✓history:foreign_student (0.632) | ✓code:gatq (0.058) | code:student_status (0.050) | table:dwd_student_score (0.045) | history:student_avg_score (0.044)
- 向量：✓history:foreign_student (1.000) | history:senior_title_ratio (1.000) | history:student_avg_score (1.000) | table:ods_teacher_raw (1.000) | history:college_teacher_count (1.000)
- 混合：✓history:foreign_student (0.033) | history:student_avg_score (0.031) | table:dwd_dorm (0.030) | rule:current_student (0.030) | ✓code:gatq (0.029)

### q20 课程学分和开课单位
期望：table:dwd_course、table:dm_org
- 词法：✓table:dwd_course (0.447) | table:dwd_student_score (0.121) | ✓table:dm_org (0.043) | history:student_avg_score (0.035) | table:dwd_teacher_basic (0.017)
- 向量：history:student_avg_score (1.000) | history:senior_title_ratio (1.000) | history:foreign_student (1.000) | history:college_teacher_count (1.000) | code:identity (1.000)
- 混合：history:student_avg_score (0.032) | table:dwd_student_score (0.030) | ✓table:dwd_course (0.029) | table:dwd_employment (0.028) | table:dwd_teacher_degree (0.027)

### q21 论文发表数量按学院统计
期望：table:dwd_paper、table:dwd_teacher_basic、table:dm_org
- 词法：✓table:dwd_paper (0.224) | history:college_teacher_count (0.110) | history:student_avg_score (0.103) | history:senior_title_ratio (0.083) | rule:active_teacher (0.053)
- 向量：history:senior_title_ratio (1.000) | history:student_avg_score (1.000) | history:foreign_student (1.000) | history:college_teacher_count (1.000) | table:ods_teacher_raw (1.000)
- 混合：history:senior_title_ratio (0.032) | history:student_avg_score (0.032) | history:college_teacher_count (0.032) | history:foreign_student (0.031) | ✓table:dwd_paper (0.030)

### q22 专利授权数量按年份
期望：table:dwd_patent
- 词法：✓table:dwd_patent (0.348) | history:college_teacher_count (0.086) | table:dwd_undergrad (0.036) | table:dwd_admission (0.032) | table:dwd_paper (0.030)
- 向量：history:senior_title_ratio (1.000) | history:foreign_student (1.000) | history:college_teacher_count (1.000) | history:student_avg_score (1.000) | table:ods_teacher_raw (1.000)
- 混合：history:college_teacher_count (0.032) | ✓table:dwd_patent (0.030) | table:dwd_admission (0.029) | table:dwd_teacher_basic (0.028) | table:ods_teacher_raw (0.028)

### q23 不同职称老师的薪资中位数
期望：table:dwd_salary、table:dwd_teacher_title
- 词法：rule:senior_title (0.211) | history:senior_title_ratio (0.177) | ✓table:dwd_teacher_title (0.168) | table:dwd_teacher_basic (0.000) | table:dwd_teacher_status (0.000)
- 向量：history:senior_title_ratio (1.000) | history:college_teacher_count (1.000) | history:foreign_student (1.000) | history:student_avg_score (1.000) | code:identity (1.000)
- 混合：history:senior_title_ratio (0.033) | rule:senior_title (0.030) | ✓table:dwd_teacher_title (0.029) | table:dwd_teacher_status (0.028) | table:dwd_teacher_degree (0.028)

### q24 dwd_teacher_basic 里工号和所在单位字段
期望：table:dwd_teacher_basic
- 词法：✓table:dwd_teacher_basic (2.331) | table:dwd_grad (0.189) | table:dwd_undergrad (0.183) | table:dwd_retired (0.175) | table:dwd_foreign_teacher (0.175)
- 向量：table:dwd_dorm (1.000) | table:ods_teacher_raw (1.000) | table:dwd_student_aid (1.000) | table:dwd_retired (1.000) | table:dm_teacher_snapshot (1.000)
- 混合：✓table:dwd_teacher_basic (0.032) | table:dwd_retired (0.031) | table:dwd_undergrad (0.031) | table:dm_teacher_snapshot (0.031) | table:dwd_grad (0.030)
