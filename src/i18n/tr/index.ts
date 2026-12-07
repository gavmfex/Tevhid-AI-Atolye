// Bölüm sözlüklerini birleştirir. Yeni bir sözlük eklerken buraya import edin.
import common from './common'
import projectHome from './project-home'
import chats from './chats'
import voice from './voice'
import files from './files'
import mcp from './mcp'
import settings from './settings'
import workspace from './workspace'
import screens from './screens'
import projects from './projects'
import agentchat from './agentchat'
import checkpoints from './checkpoints'
import radar from './radar'
import defter from './defter'
import tasks from './tasks'
import builds from './builds'
import assets from './assets'
import production from './production'
import chatflow from './chatflow'
import perf from './perf'
import learning from './learning'
import taskgraph from './taskgraph'
import engine from './engine'
import rewards from './rewards'
import issues from './issues'
import prototypes from './prototypes'
import mockups from './mockups'
import screenshots from './screenshots'
import layout from './layout'
import worknet from './worknet'
import emojis from './emojis'
import features from './features'
import readiness from './readiness'
import issueLive from './issue-live'
import issueLists from './issue-lists'
import plans from './plans'
import chatLabels from './chat-labels'
import home from './home'
import ultra from './ultra'
import workReport from './work-report'
import sounds from './sounds'
import training from './training'

const tr: Record<string, string> = { ...home, ...common, ...chats, ...voice, ...files, ...mcp, ...settings, ...workspace, ...screens, ...projects, ...agentchat, ...checkpoints, ...radar, ...defter, ...tasks, ...builds, ...assets, ...production, ...chatflow, ...perf, ...learning, ...taskgraph, ...engine, ...rewards, ...issues, ...prototypes, ...mockups, ...screenshots, ...layout, ...worknet }
Object.assign(tr, emojis) // Emojiler
Object.assign(tr, chatLabels) // Sohbet etiketleri
Object.assign(tr, features) // Özellikler
Object.assign(tr, readiness) // Bağlantılar, varlık inceleme durumu
Object.assign(tr, issueLive) // Yapılacaklar: işin son sohbeti
Object.assign(tr, issueLists) // Yapılacaklar: kayıtlı listeler
Object.assign(tr, plans) // Plan Ağı
Object.assign(tr, projectHome) // Projenin kendi ekranları
Object.assign(tr, ultra) // Ultra Takip
Object.assign(tr, workReport) // İş raporu
Object.assign(tr, sounds) // Oyun Sesleri
Object.assign(tr, training) // Eğitim haritası
export default tr
