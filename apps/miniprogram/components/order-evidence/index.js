Component({properties:{compact:{type:Boolean,value:false},groups:{type:Array,value:[]}},data:{expanded:false},methods:{toggle(){this.setData({expanded:!this.data.expanded});},stop(){}}});
