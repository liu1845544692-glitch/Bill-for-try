const express = require('express');
const router = express.Router();
const categoryModel = require('../models/category');
const subcategoryModel = require('../models/subcategory');

router.get('/', (req, res) => {
  res.json(categoryModel.getAllCategories());
});

// 保存大分类排序（数组下标即新 sort_order，仅需传同一类型的 ids）
router.post('/sort', (req, res) => {
  const { ids } = req.body;
  if (!Array.isArray(ids) || ids.length === 0) return res.status(400).json({ error: 'ids 必填且不能为空数组' });
  categoryModel.reorderCategories(ids.map(Number));
  res.json({ success: true });
});

// 保存小分类排序（仅需传同一个大分类下的 ids）
router.post('/subcategories/sort', (req, res) => {
  const { ids } = req.body;
  if (!Array.isArray(ids) || ids.length === 0) return res.status(400).json({ error: 'ids 必填且不能为空数组' });
  subcategoryModel.reorderSubcategories(ids.map(Number));
  res.json({ success: true });
});

router.post('/', (req, res) => {
  const { name, category_type } = req.body;
  const validTypes = ['purchase_expense', 'operation_expense', 'sales_income'];
  if (!name || !category_type) return res.status(400).json({ error: '名称和类型必填' });
  if (!validTypes.includes(category_type)) return res.status(400).json({ error: '无效的 category_type' });
  try {
    const cat = categoryModel.createCategory({ name, category_type });
    res.json(cat);
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

router.put('/:id', (req, res) => {
  const { name, is_active } = req.body;
  const id = parseInt(req.params.id, 10);
  try {
    const activeFlag = is_active === undefined || is_active === null ? undefined : Number(is_active);
    let cat;
    if (activeFlag === 1) {
      cat = categoryModel.activateCategoryWithSubs(id);
      if (name) cat = categoryModel.updateCategory(id, { name });
    } else if (activeFlag === 0) {
      cat = categoryModel.deactivateCategoryWithSubs(id);
    } else {
      cat = categoryModel.updateCategory(id, { name, is_active });
    }
    if (!cat) return res.status(404).json({ error: '分类不存在' });
    res.json(cat);
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

router.delete('/:id', (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: '无效的大分类 ID' });
  const result = categoryModel.deleteCategory(id);
  if (result.code === 'NOT_FOUND') return res.status(404).json({ error: result.error });
  if (result.code === 'HAS_DATA') {
    // 有数据：不能删除，改为停用，保护历史数据
    categoryModel.deactivateCategoryWithSubs(id);
    return res.json({ success: true, action: 'deactivated' });
  }
  res.json({ success: true, action: 'deleted' });
});

router.post('/:id/subcategories', (req, res) => {
  const { name } = req.body;
  if (!name) return res.status(400).json({ error: '名称必填' });
  const category_id = parseInt(req.params.id, 10);
  const category = categoryModel.getCategoryById(category_id);
  if (!category) return res.status(404).json({ error: '大分类不存在' });
  try {
    const sub = subcategoryModel.createSubcategory({ category_id, name });
    res.json(sub);
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

router.put('/subcategories/:id', (req, res) => {
  const { name, is_active } = req.body;
  try {
    const sub = subcategoryModel.updateSubcategory(parseInt(req.params.id, 10), { name, is_active });
    if (!sub) return res.status(404).json({ error: '小分类不存在' });
    res.json(sub);
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

router.delete('/subcategories/:id', (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: '无效的小分类 ID' });

  const result = subcategoryModel.deleteSubcategory(id);
  if (result.code === 'NOT_FOUND') return res.status(404).json({ error: result.error });
  if (result.code === 'HAS_DATA') {
    // 有数据：服务端已确认不能删除，改为停用
    subcategoryModel.updateSubcategory(id, { is_active: 0 });
    return res.json({ success: true, action: 'deactivated' });
  }
  res.json({ success: true, action: 'deleted' });
});

module.exports = router;
