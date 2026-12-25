import { useMemo, useState } from 'react';
import {
  Alert,
  App,
  Button,
  Col,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Row,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import { Pencil, Plus, RotateCcw, Search, Trash2 } from 'lucide-react';
import { request } from '../lib/api';
import { useRows } from '../lib/useRows';
import type { SystemUpdateItem, UpdateCategory, UpdateScope } from '../lib/systemUpdates';

const categoryColor: Record<UpdateCategory, string> = {
  新增功能: 'blue',
  功能优化: 'green',
  bug修改: 'orange',
};

type FormValues = {
  date: string;
  version: string;
  title: string;
  category: UpdateCategory;
  scopes: UpdateScope[];
  summary: string;
  highlightsText: string;
  releaseStatus: string;
  confirmedEffort?: number | null;
};

function todayBeijing(): string {
  return new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
}

export default function SystemUpdates() {
  const { rows: rawRows, loading, error, reload } = useRows<SystemUpdateItem>('/system-updates');
  const { message } = App.useApp();
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<UpdateCategory | ''>('');
  const [scope, setScope] = useState<UpdateScope | ''>('');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [editing, setEditing] = useState<SystemUpdateItem | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm<FormValues>();

  const rows = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    return rawRows.filter(item => {
      if (category && item.category !== category) return false;
      if (scope && !item.scopes.includes(scope)) return false;
      if (!keyword) return true;
      return [item.title, item.summary, item.version, item.releaseStatus, item.confirmedEffort || '', ...item.highlights]
        .join(' ')
        .toLowerCase()
        .includes(keyword);
    });
  }, [rawRows, search, category, scope]);

  const stats = useMemo(() => {
    const round2 = (n: number) => Math.round(n * 100) / 100;
    let totalHours = 0;
    const byCategory: Record<UpdateCategory, number> = { 新增功能: 0, 功能优化: 0, bug修改: 0 };
    for (const item of rows) {
      const hours = Number(item.confirmedEffort || 0);
      if (!Number.isFinite(hours) || hours <= 0) continue;
      totalHours += hours;
      if (item.category in byCategory) byCategory[item.category] += hours;
    }
    return {
      count: rows.length,
      totalHours: round2(totalHours),
      新增功能: round2(byCategory.新增功能),
      功能优化: round2(byCategory.功能优化),
      bug修改: round2(byCategory.bug修改),
    };
  }, [rows]);

  const toggleExpand = (id: string) => {
    setExpandedIds(current => ({ ...current, [id]: !current[id] }));
  };

  const openCreate = () => {
    setEditing(null);
    form.setFieldsValue({
      date: todayBeijing(),
      version: '',
      title: '',
      category: '功能优化',
      scopes: ['网页后台'],
      summary: '',
      highlightsText: '',
      releaseStatus: '后台已上线',
      confirmedEffort: undefined,
    });
    setModalOpen(true);
  };

  const openEdit = (item: SystemUpdateItem) => {
    setEditing(item);
    form.setFieldsValue({
      date: item.date,
      version: item.version,
      title: item.title,
      category: item.category,
      scopes: item.scopes,
      summary: item.summary,
      highlightsText: item.highlights.join('\n'),
      releaseStatus: item.releaseStatus,
      confirmedEffort: item.confirmedEffort !== null && item.confirmedEffort !== '' && !Number.isNaN(Number(item.confirmedEffort)) ? Number(item.confirmedEffort) : undefined,
    });
    setModalOpen(true);
  };

  const handleSave = async () => {
    const values = await form.validateFields();
    const highlights = (values.highlightsText || '')
      .split('\n')
      .map(line => line.trim())
      .filter(Boolean);
    const payload = {
      date: values.date.trim(),
      version: values.version.trim(),
      title: values.title.trim(),
      category: values.category,
      scopes: values.scopes,
      summary: values.summary.trim(),
      highlights,
      releaseStatus: values.releaseStatus.trim(),
      confirmedEffort: values.confirmedEffort !== undefined && values.confirmedEffort !== null ? String(values.confirmedEffort) : null,
    };
    setSaving(true);
    try {
      if (editing) {
        await request(`/system-updates/${editing.id}`, { method: 'PATCH', body: payload });
        message.success('更新记录已修改');
      } else {
        await request('/system-updates', { method: 'POST', body: payload });
        message.success('已新增更新记录');
      }
      setModalOpen(false);
      reload();
    } catch (failure) {
      message.error((failure as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await request(`/system-updates/${id}`, { method: 'DELETE' });
      message.success('已删除该记录');
      reload();
    } catch (failure) {
      message.error((failure as Error).message);
    }
  };

  return (
    <section className="list-page">
      <div className="page-heading">
        <h1>系统更新记录</h1>
        <div className="actions">
          <Button icon={<RotateCcw size={16} />} onClick={reload} loading={loading}>刷新</Button>
          <Button type="primary" icon={<Plus size={16} />} onClick={openCreate}>新增记录</Button>
        </div>
      </div>

      {error && <Alert type="error" showIcon style={{ marginBottom: 12 }} title={error} action={<Button size="small" onClick={reload}>重试</Button>} />}

      <div className="filter-bar">
        <Input
          className="search-input"
          aria-label="搜索更新记录"
          placeholder="搜索功能名称、内容或版本"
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
            { value: 'bug修改', label: 'bug修改' },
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

      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 12, padding: '8px 14px', background: '#fafafa', border: '1px solid #f0f0f0', borderRadius: 8 }}>
        <Space size={16} wrap>
          <span>筛选结果：<strong>{stats.count}</strong> 条</span>
          <span>合计耗时：<strong style={{ fontSize: 16, color: '#1677ff' }}>{stats.totalHours}</strong> 小时</span>
        </Space>
        <Space size={12} wrap>
          <Tag color={categoryColor.新增功能}>新增功能 {stats.新增功能} 小时</Tag>
          <Tag color={categoryColor.功能优化}>功能优化 {stats.功能优化} 小时</Tag>
          <Tag color={categoryColor.bug修改}>bug修改 {stats.bug修改} 小时</Tag>
        </Space>
      </div>

      <Table<SystemUpdateItem>
        rowKey="id"
        size="small"
        loading={loading}
        dataSource={rows}
        pagination={{ pageSize: 10, showSizeChanger: true, showTotal: total => `共 ${total} 条` }}
        scroll={{ x: 860 }}
        columns={[
          {
            title: '日期',
            dataIndex: 'date',
            width: 115,
            render: (value: string) => <strong>{value}</strong>,
          },
          {
            title: '版本',
            dataIndex: 'version',
            width: 165,
            render: (value: string) => <Typography.Text type="secondary">{value}</Typography.Text>,
          },
          {
            title: '类型',
            dataIndex: 'category',
            width: 96,
            render: (value: UpdateCategory) => <Tag color={categoryColor[value]}>{value}</Tag>,
          },
          {
            title: '耗时（小时）',
            dataIndex: 'confirmedEffort',
            width: 120,
            render: (value: string | null) => value ? `${value} 小时` : <Typography.Text type="secondary">-</Typography.Text>,
          },
          {
            title: '内容',
            width: 460,
            render: (_, row) => {
              const expanded = Boolean(expandedIds[row.id]);
              return (
                <div>
                  <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
                    <strong>{row.title}</strong>
                    <Button
                      type="link"
                      size="small"
                      style={{ padding: 0, height: 'auto', flexShrink: 0 }}
                      onClick={() => toggleExpand(row.id)}
                    >
                      {expanded ? '收起' : '查看更多'}
                    </Button>
                  </div>
                  {expanded && (
                    <div style={{ marginTop: 6 }}>
                      <Typography.Text type="secondary" style={{ display: 'block', marginBottom: 4 }}>
                        {row.summary}
                      </Typography.Text>
                      {row.highlights.length > 0 && (
                        <ul style={{ margin: '4px 0 6px', paddingLeft: 18 }}>
                          {row.highlights.map((point, index) => (
                            <li key={index} style={{ fontSize: 13 }}>{point}</li>
                          ))}
                        </ul>
                      )}
                      <Space wrap size={[4, 4]}>
                        {row.scopes.map(item => (
                          <Tag key={item}>{item}</Tag>
                        ))}
                        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                          {row.releaseStatus}
                        </Typography.Text>
                      </Space>
                    </div>
                  )}
                </div>
              );
            },
          },
          {
            title: '操作',
            width: 120,
            fixed: 'right',
            render: (_, row) => (
              <Space size={4}>
                <Button type="link" size="small" icon={<Pencil size={14} />} onClick={() => openEdit(row)}>编辑</Button>
                <Popconfirm title="确认删除这条更新记录？" onConfirm={() => handleDelete(row.id)}>
                  <Button type="link" size="small" danger icon={<Trash2 size={14} />}>删除</Button>
                </Popconfirm>
              </Space>
            ),
          },
        ]}
      />

      <Modal
        title={editing ? '编辑更新记录' : '新增更新记录'}
        open={modalOpen}
        onCancel={() => !saving && setModalOpen(false)}
        onOk={handleSave}
        confirmLoading={saving}
        okText="保存"
        width={640}
      >
        <Form form={form} layout="vertical">
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="date" label="更新日期" rules={[{ required: true, message: '请填写日期' }, { pattern: /^\d{4}-\d{2}-\d{2}$/, message: '格式为 YYYY-MM-DD' }]}>
                <Input type="date" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="category" label="更新类型" rules={[{ required: true, message: '请选择类型' }]}>
                <Select options={[
                  { value: '新增功能', label: '新增功能' },
                  { value: '功能优化', label: '功能优化' },
                  { value: 'bug修改', label: 'bug修改' },
                ]} />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="version" label="版本说明" rules={[{ required: true, message: '请填写版本说明' }]}>
                <Input placeholder="例如：后台已上线 · 小程序 1.12.2" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="scopes" label="涉及终端" rules={[{ required: true, message: '请选择至少一个终端' }]}>
                <Select mode="multiple" options={[
                  { value: '网页后台', label: '网页后台' },
                  { value: '微信小程序', label: '微信小程序' },
                  { value: '服务端', label: '服务端' },
                ]} />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="title" label="标题（业务大白话）" rules={[{ required: true, message: '请填写标题' }]}>
            <Input placeholder="例如：优化订单加载速度，减少手机端网络超时提示" />
          </Form.Item>
          <Form.Item name="summary" label="解决的问题与整体效果" rules={[{ required: true, message: '请填写说明' }]}>
            <Input.TextArea rows={2} placeholder="简要说明优化前遇到了什么问题，改完后有什么效果" />
          </Form.Item>
          <Form.Item name="highlightsText" label="具体改动要点（每行一条，选填）">
            <Input.TextArea rows={3} placeholder="每行填写一条具体改动，系统会自动展示为要点列表" />
          </Form.Item>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="releaseStatus" label="当前上线状态" rules={[{ required: true, message: '请填写上线状态' }]}>
                <Input placeholder="例如：网页后台已上线 / 小程序开发版已上传" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="confirmedEffort" label="耗时（小时，选填）">
                <InputNumber min={0} max={9999} precision={2} style={{ width: '100%' }} placeholder="例如：8" addonAfter="小时" />
              </Form.Item>
            </Col>
          </Row>
        </Form>
      </Modal>
    </section>
  );
}
