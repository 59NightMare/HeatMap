<template>
  <div class="heatmap-container">
    <div ref="threeContainer" class="three-container"></div>
  </div>
</template>

<script setup lang="ts">
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { onMounted, onUnmounted, ref } from 'vue'
// import { HeatMap3D } from '../HeatMap3D'
import { HeatMap3D } from '../HeatMap3D(instancedMesh版本)'

const threeContainer = ref<HTMLDivElement>();

let scene: THREE.Scene;
let camera: THREE.PerspectiveCamera;
let renderer: THREE.WebGLRenderer;
let controls: OrbitControls;
let heatMap: HeatMap3D;
let animationId: number;

const initThreeJS = () => {
  if (!threeContainer.value) return;

  // 创建场景
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000011);

  // 创建相机
  camera = new THREE.PerspectiveCamera(
    75,
    threeContainer.value.clientWidth / threeContainer.value.clientHeight,
    0.1,
    1000
  );
  camera.position.set(0, 0,100);

  // 创建渲染器
  renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(threeContainer.value.clientWidth, threeContainer.value.clientHeight);
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setClearColor(0x000011);
  threeContainer.value.appendChild(renderer.domElement);

  // 添加环境光
  const ambientLight = new THREE.AmbientLight(0x404040, 0.3);
  scene.add(ambientLight);

  // 添加方向光
  const directionalLight = new THREE.DirectionalLight(0xffffff, 0.5);
  directionalLight.position.set(10, 10, 10);
  scene.add(directionalLight);

  // 添加地图背景平面
  const mapGeometry = new THREE.PlaneGeometry(120, 120);
  const mapMaterial = new THREE.MeshBasicMaterial({ 
    color: 0x1a1a2e,
    transparent: true,
    opacity: 0.8
  });
  const mapPlane = new THREE.Mesh(mapGeometry, mapMaterial);
  mapPlane.rotation.x = -Math.PI / 2;
  mapPlane.position.y = -0.1;
  scene.add(mapPlane);

  // 添加参考网格
  const gridHelper = new THREE.GridHelper(100, 200, 0x444444, 0x222222);
  gridHelper.rotateX(Math.PI / 2);
  scene.add(gridHelper);

  // 添加轨道控制器
  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.05;
  controls.enableZoom = true;
  controls.enableRotate = true;
  controls.enablePan = true;

  // 初始化热力图（传入容器元素）
  heatMap = new HeatMap3D(scene, renderer, camera, threeContainer.value);
  
  // 添加控制器事件监听（实现缩放聚合功能）
  // heatMap.addControlsEvent(controls);
    heatMap.addControlsEvent(controls);

  // 开始渲染循环
  animate();
};

const animate = () => {
  animationId = requestAnimationFrame(animate);
  // 使用热力图的后期处理渲染
  heatMap.render();
};

const addRandomHeatPoints = () => {
  const points = [];
  const count = 300;
  
  // // 创建一些热力聚集区域，模拟真实的热力图数据
  const hotspots = [
    { x: -20, y: 15, radius: 25, intensity: 0.8 },
    { x: 10, y: -10, radius: 20, intensity: 0.9 },
    { x: 25, y: 20, radius: 15, intensity: 0.7 },
    { x: -15, y: -25, radius: 18, intensity: 0.6 }
  ];
  
  for (let i = 0; i <= count; i++) {
    let point;
    
    if (Math.random() < 0.7) {
      // 70%的点在热点区域附近
      const hotspot = hotspots[Math.floor(Math.random() * hotspots.length)];
      const angle = Math.random() * Math.PI * 2;
      const distance = Math.random() * hotspot.radius;
      
      point = {
        x: hotspot.x + Math.cos(angle) * distance,
        y: hotspot.y + Math.sin(angle) * distance,
        z: 0.1,
        intensity: (hotspot.intensity + Math.random() * 0.3)
      };
    } else {
      // 30%的点随机分布
      point = {
        x: (Math.random() - 0.5) * 80,
        y: (Math.random() - 0.5) * 80,
        z: 0.1,
        intensity: Math.random() * 0.4
      };
    }
    
    points.push(point);
  }
  // heatMap.test2();
  heatMap.addHeatPoints(points);
};




const handleResize = () => {
  if (!threeContainer.value) return;
  
  const width = threeContainer.value.clientWidth;
  const height = threeContainer.value.clientHeight;
  
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  renderer.setSize(width, height);
  
  // 更新后期处理器大小
  heatMap.handleResize(width, height);
};

onMounted(() => {
  initThreeJS();
  addRandomHeatPoints();
  window.addEventListener('resize', handleResize);
});

onUnmounted(() => {
  if (animationId) {
    cancelAnimationFrame(animationId);
  }
  window.removeEventListener('resize', handleResize);
  if (controls) {
    controls.dispose();
  }
  if (renderer) {
    renderer.dispose();
  }
  // 清理热力图资源
  if (heatMap) {
    heatMap.clearHeatPoints();
  }
});

</script>

<style scoped>
.heatmap-container {
  display: flex;
  height: 100vh;
  font-family: Arial, sans-serif;
}

.three-container {
  flex: 1;
  position: relative;
  cursor: grab;
}

.three-container:active {
  cursor: grabbing;
}

.controls {
  width: 300px;
  padding: 20px;
  background: #f5f5f5;
  border-left: 1px solid #ddd;
  overflow-y: auto;
}

.controls h3 {
  margin-top: 0;
  color: #333;
  border-bottom: 2px solid #007bff;
  padding-bottom: 10px;
}

.controls button {
  display: block;
  width: 100%;
  margin: 10px 0;
  padding: 12px;
  background: #007bff;
  color: white;
  border: none;
  border-radius: 4px;
  cursor: pointer;
  font-size: 14px;
  transition: background-color 0.3s;
}

.controls button:hover {
  background: #0056b3;
}

.slider-group {
  margin: 20px 0;
}

.slider-group label {
  display: block;
  margin-bottom: 8px;
  font-weight: bold;
  color: #555;
}

.slider-group input[type="range"] {
  width: 100%;
  margin: 10px 0;
}

.slider-group input[type="range"]::-webkit-slider-thumb {
  appearance: none;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: #007bff;
  cursor: pointer;
}

.slider-group input[type="range"]::-webkit-slider-track {
  width: 100%;
  height: 8px;
  cursor: pointer;
  background: #ddd;
  border-radius: 4px;
}
</style>
