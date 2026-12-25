import { useMemo, useState } from 'react';
import { Alert, Card, Col, Input, Row, Select, Space, Statistic, Table, Tag, Typography } from 'antd';
import { Search } from 'lucide-react';
import { SYSTEM_UPDATES, type SystemUpdateItem, type UpdateCategory, type UpdateScope } from '../lib/systemUpdates';

const categoryColor: Record<UpdateCategory, string> = {
  新增功能: 'blue',
  功能优化: 'green',
  问题修复: 'orange',
};

export default function SystemUpdates() {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<UpdateCategory | ''>('');
  const [scope, setScope] = useState<UpdateScope | ''>('');

  const rows = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    return SYSTEM_UPDATES.filter(item => {
      if (category && item.category !== category) return false;
      if (scope && !item.scopes.includes(scope)) return false;
      if (!keyword) return true;
      return [item.title, item.summary, item.version, item.releaseStatus, ...item.highlights]
        .join(' ')
        .toLowerCase()
        .includes(keyword);
    });
  }, [search, category, scope]);

  const recordedMinutes = useMemo(
    () => rows.reduce((sum, item) => sum + item.durationMinutes, 0),
    [rows],
  );

  return (
    <section className="list-page">
      <div className="page-heading">
        <div>
          <h1>系统更新记录</h1>
          <Typography.Text type="secondary">
            面向管理与业务视角的系统迭代、问题修复及上线进度台账
          </Typography.Text>
        </div>
      </div>

      <Row gutter={[16, 16]} style={{ marginBottom: 16 }}>
        <Col xs={24} sm={8}>
          <Card size="small">
            <Statistic title="当前展示批次" value={rows.length} suffix="次更新" />
          </Card>
        </Col>
        <Col xs={24} sm={8}>
          <Card size="small">
            <Statistic title="最近更新日期" value={rows[0]?.date || '-'} />
          </Card>
        </Col>
        <Col xs={24} sm={8}>
          <Card size="small">
            <Statistic
              title="自动记录工时（待核对）"
              value={recordedMinutes.toFixed(2)}
              suffix="分钟"
            />
          </Card>
        </Col>
      </Row>

      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        title="工时与发布说明：列表中“记录工时”来自开发协作自动观测台账，尚未确认结算；微信小程序开发版需经真机体验与提审后方可对全员生效。"
      />

      <div className="filter-bar">
        <Input
          className="search-input"
          aria-label="搜索更新记录"
          placeholder="搜索功能名称、效果说明或版本"
          prefix={<Search size={16} />}
          value={search}
          allowClear
          onChange={event => setSearch(event.target.value)}
        />
        <Select
          aria-label="更新类型"
          placeholder="全部类型"
          allowClear
          value={category || undefined}
          onChange={value => setCategory(value || '')}
          options={[
            { value: '新增功能', label: '新增功能' },
            { value: '功能优化', label: '功能优化' },
            { value: '问题修复', label: '问题修复' },
          ]}
        />
        <Select
          aria-label="涉及端"
          placeholder="全部终端"
          allowClear
          value={scope || undefined}
          onChange={value => setScope(value || '')}
          options={[
            { value: '网页后台', label: '网页后台' },
            { value: '微信小程序', label: '微信小程序' },
            { value: '服务端', label: '服务端' },
          ]}
        />
      </div>

      <Table<SystemUpdateItem>
        rowKey="id"
        dataSource={rows}
        pagination={{ pageSize: 10, showSizeChanger: true, showTotal: total => `共 ${total} 条更新` }}
        scroll={{ x: 960 }}
        columns={[
          {
            title: '日期与版本',
            width: 170,
            render: (_, row) => (
              <Space direction="vertical" size={2}>
                <strong>{row.date}</strong>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  {row.version}
                </Typography.Text>
              </Space>
            ),
          },
          {
            title: '类型',
            dataIndex: 'category',
            width: 100,
            render: (value: UpdateCategory) => <Tag color={categoryColor[value]}>{value}</Tag>,
          },
          {
            title: '更新内容与业务效果',
            width: 440,
            render: (_, row) => (
              <Space direction="vertical" size={4}>
                <strong>{row.title}</strong>
                <Typography.Text type="secondary">{row.summary}</Typography.Text>
                <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                  {row.highlights.map((point, index) => (
                    <li key={index} style={{ fontSize: 13 }}>{point}</li>
                  ))}
                </ul>
              </Space>
            ),
          },
          {
            title: '涉及端',
            width: 150,
            render: (_, row) => (
              <Space wrap size={[4, 4]}>
                {row.scopes.map(item => (
                  <Tag key={item}>{item}</Tag>
                ))}
              </Space>
            ),
          },
          {
            title: '当前上线状态',
            dataIndex: 'releaseStatus',
            width: 190,
          },
          {
            title: '记录工时',
            width: 130,
            render: (_, row) => (
              <Space direction="vertical" size={2}>
                <span>{row.durationMinutes > 0 ? `${row.durationMinutes.toFixed(2)} 分钟` : '未单列'}</span>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  {row.settlementStatus}
                </Typography.Text>
              </Space>
            ),
          },
        ]}
      />
    </section>
  );
}
